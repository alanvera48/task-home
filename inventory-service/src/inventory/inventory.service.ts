import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomUUID } from 'crypto';
import { RabbitMqService } from '../common/rabbitmq/rabbitmq.service';
import { UpsertStockDto } from './dto';
import { Reservation, ReservationDocument } from './reservation.schema';
import { StockItem, StockItemDocument } from './stock.schema';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @InjectModel(StockItem.name)
    private readonly stockModel: Model<StockItemDocument>,
    @InjectModel(Reservation.name)
    private readonly reservationModel: Model<ReservationDocument>,
    private readonly rabbitMqService: RabbitMqService,
  ) {}

  async upsertStock(dto: UpsertStockDto): Promise<StockItemDocument> {
    return this.stockModel
      .findOneAndUpdate(
        { sku: dto.sku },
        { $set: { sku: dto.sku, availableQuantity: dto.available } },
        { upsert: true, new: true },
      )
      .exec();
  }

  async getStock(sku: string): Promise<StockItemDocument> {
    const stock = await this.stockModel.findOne({ sku }).exec();
    if (!stock) throw new NotFoundException('SKU not found');
    return stock;
  }

  async handleOrderCreated(event: {
    payload: {
      orderId: string;
      items: Array<{ sku: string; quantity: number }>;
    };
  }): Promise<void> {
    const { orderId, items } = event.payload;

    // Fix over here to show the idempotency issue and check if the order is already processed
    const existing = await this.reservationModel.findOne({ orderId }).exec();
    if (existing) {
      this.logger.log(
        `Order ${orderId} already processed (${existing.status}), re-publishing`,
      );
      if (existing.status === 'RESERVED') {
        await this.publishInventoryReserved(orderId);
      } else if (existing.status === 'FAILED') {
        await this.publishInventoryRejected(orderId);
      }
      return;
    }

    const session = await this.stockModel.db.startSession();
    let reservedSuccessfully = false;

    try {
      await session.withTransaction(async () => {
        // Fix over here to check if the order is already processed
        const existingInTx = await this.reservationModel
          .findOne({ orderId }, null, { session })
          .exec();
        if (existingInTx) {
          reservedSuccessfully = existingInTx.status === 'RESERVED';
          return;
        }

        let hasInsufficientStock = false;

        for (const item of items) {
          const updated = await this.stockModel
            .findOneAndUpdate(
              { sku: item.sku, availableQuantity: { $gte: item.quantity } },
              {
                $inc: {
                  availableQuantity: -item.quantity,
                  reservedQuantity: item.quantity,
                },
              },
              { session, new: true },
            )
            .exec();

          if (!updated) {
            hasInsufficientStock = true;
            break;
          }
        }

        const status = hasInsufficientStock ? 'FAILED' : 'RESERVED';
        await this.reservationModel.create([{ orderId, status, items }], {
          session,
        });
        reservedSuccessfully = !hasInsufficientStock;
      });
    } finally {
      await session.endSession();
    }

    if (reservedSuccessfully) {
      await this.publishInventoryReserved(orderId);
      this.logger.log(`Stock reserved for order ${orderId}`);
    } else {
      await this.publishInventoryRejected(orderId);
      this.logger.log(`Insufficient stock for order ${orderId}`);
    }
  }

  async handleOrderCancelled(event: {
    payload: { orderId: string };
  }): Promise<void> {
    const { orderId } = event.payload;

    const session = await this.stockModel.db.startSession();

    try {
      await session.withTransaction(async () => {
        const reservation = await this.reservationModel
          .findOneAndUpdate(
            { orderId, status: 'RESERVED' },
            { $set: { status: 'RELEASED' } },
            { session, new: false },
          )
          .exec();

        if (!reservation) {
          this.logger.log(
            `Order ${orderId} has no RESERVED reservation, skipping`,
          );
          return;
        }

        for (const item of reservation.items) {
          await this.stockModel
            .findOneAndUpdate(
              { sku: item.sku },
              {
                $inc: {
                  availableQuantity: item.quantity,
                  reservedQuantity: -item.quantity,
                },
              },
              { session },
            )
            .exec();
        }

        this.logger.log(`Stock released for order ${orderId}`);
      });
    } finally {
      await session.endSession();
    }
  }

  private async publishInventoryReserved(orderId: string): Promise<void> {
    await this.rabbitMqService.publish('inventory.reserved', {
      eventId: randomUUID(),
      eventType: 'InventoryReserved',
      occurredAt: new Date().toISOString(),
      payload: { orderId },
    });
  }

  private async publishInventoryRejected(orderId: string): Promise<void> {
    await this.rabbitMqService.publish('inventory.rejected', {
      eventId: randomUUID(),
      eventType: 'InventoryRejected',
      occurredAt: new Date().toISOString(),
      payload: { orderId, reason: 'INSUFFICIENT_STOCK' },
    });
  }
}
