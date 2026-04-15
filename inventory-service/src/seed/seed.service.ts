import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { StockItem, StockItemDocument } from '../inventory/stock.schema';
import { Seed, SeedDocument } from './seed.schema';

const SEED_NAME = 'initial-stock';

const INITIAL_STOCK = [
  { sku: 'TSHIRT-S', available: 50 },
  { sku: 'TSHIRT-M', available: 50 },
  { sku: 'TSHIRT-L', available: 50 },
  { sku: 'SNEAKERS-42', available: 30 },
  { sku: 'SNEAKERS-43', available: 30 },
  { sku: 'SNEAKERS-44', available: 20 },
  { sku: 'LAPTOP-PRO-15', available: 10 },
  { sku: 'LAPTOP-AIR-13', available: 15 },
  { sku: 'HEADPHONES-BT', available: 100 },
  { sku: 'BACKPACK-URBAN', available: 40 },
];

@Injectable()
export class SeedService implements OnModuleInit {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectModel(StockItem.name) private readonly stockModel: Model<StockItemDocument>,
    @InjectModel(Seed.name) private readonly seedModel: Model<SeedDocument>,
  ) {}

  async onModuleInit(): Promise<void> {
    const alreadyRan = await this.seedModel.findOne({ name: SEED_NAME }).exec();
    if (alreadyRan) {
      this.logger.log(`Seed "${SEED_NAME}" already ran on ${alreadyRan.completedAt.toISOString()}, skipping`);
      return;
    }

    this.logger.log(`Running seed "${SEED_NAME}"...`);

    for (const item of INITIAL_STOCK) {
      await this.stockModel.findOneAndUpdate(
        { sku: item.sku },
        { $set: { sku: item.sku, availableQuantity: item.available, reservedQuantity: 0 } },
        { upsert: true },
      );
    }

    await this.seedModel.create({ name: SEED_NAME, completedAt: new Date() });

    this.logger.log(`Seed "${SEED_NAME}" completed — ${INITIAL_STOCK.length} SKUs loaded`);
  }
}
