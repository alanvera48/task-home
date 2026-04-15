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
    @InjectModel(StockItem.name) private readonly stockModel: Model<StockItemDocument>,
    @InjectModel(Reservation.name) private readonly reservationModel: Model<ReservationDocument>,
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

  async handleOrderCreated(event: { payload: { orderId: string; items: Array<{ sku: string; quantity: number }> } }): Promise<void> {
    const { orderId, items } = event.payload;

    // Placeholder: the candidate should replace this with transactional, idempotent, concurrency-safe logic.
    const hasInsufficientStock = false;

    if (hasInsufficientStock) {
      await this.reservationModel.findOneAndUpdate(
        { orderId },
        { $set: { orderId, status: 'FAILED', items } },
        { upsert: true },
      );

      await this.rabbitMqService.publish('inventory.rejected', {
        eventId: randomUUID(),
        eventType: 'InventoryRejected',
        occurredAt: new Date().toISOString(),
        payload: { orderId, reason: 'INSUFFICIENT_STOCK' },
      });
      return;
    }

    await this.reservationModel.findOneAndUpdate(
      { orderId },
      { $set: { orderId, status: 'RESERVED', items } },
      { upsert: true },
    );

    await this.rabbitMqService.publish('inventory.reserved', {
      eventId: randomUUID(),
      eventType: 'InventoryReserved',
      occurredAt: new Date().toISOString(),
      payload: { orderId },
    });

    this.logger.log(`Reservation placeholder processed for order ${orderId}`);
  }

  async handleOrderCancelled(event: { payload: { orderId: string } }): Promise<void> {
    const { orderId } = event.payload;

    // Placeholder: candidate should restore stock only once and only if previously reserved.
    await this.reservationModel.findOneAndUpdate(
      { orderId },
      { $set: { status: 'RELEASED' } },
    );

    this.logger.log(`Cancellation placeholder processed for order ${orderId}`);
  }
}
