import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SeedDocument = HydratedDocument<Seed>;

@Schema({ collection: 'seeds' })
export class Seed {
  @Prop({ required: true, unique: true })
  name!: string;

  @Prop({ required: true })
  completedAt!: Date;
}

export const SeedSchema = SchemaFactory.createForClass(Seed);
