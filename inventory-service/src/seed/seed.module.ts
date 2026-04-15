import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StockItem, StockItemSchema } from '../inventory/stock.schema';
import { Seed, SeedSchema } from './seed.schema';
import { SeedService } from './seed.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: StockItem.name, schema: StockItemSchema },
      { name: Seed.name, schema: SeedSchema },
    ]),
  ],
  providers: [SeedService],
})
export class SeedModule {}
