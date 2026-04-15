import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RabbitMqService } from '../common/rabbitmq/rabbitmq.service';
import { CreateOrderDto } from './dto';
import { Order, OrderDocument } from './order.schema';
import { randomUUID } from 'crypto';

@Injectable()
export class OrdersService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    private readonly rabbitMqService: RabbitMqService,
  ) {}

  async createOrder(dto: CreateOrderDto): Promise<OrderDocument> {
    const order = await this.orderModel.create({
      customerId: dto.customerId,
      items: dto.items,
      status: 'PENDING',
    });

    await this.rabbitMqService.publish('orders.created', {
      eventId: randomUUID(),
      eventType: 'OrderCreated',
      occurredAt: new Date().toISOString(),
      payload: {
        orderId: order.id,
        customerId: order.customerId,
        items: order.items,
      },
    });

    return order;
  }

  async getOrder(id: string): Promise<OrderDocument> {
    const order = await this.orderModel.findById(id).exec();
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async cancelOrder(id: string): Promise<OrderDocument> {
    const order = await this.orderModel.findById(id).exec();
    if (!order) throw new NotFoundException('Order not found');

    if (!['PENDING', 'CONFIRMED'].includes(order.status)) {
      throw new BadRequestException(`Cannot cancel order in status ${order.status}`);
    }

    order.status = 'CANCELLED';
    await order.save();

    await this.rabbitMqService.publish('orders.cancelled', {
      eventId: randomUUID(),
      eventType: 'OrderCancelled',
      occurredAt: new Date().toISOString(),
      payload: { orderId: order.id },
    });

    return order;
  }

  async getAllOrders(): Promise<OrderDocument[]> {
    return this.orderModel.find().sort({ createdAt: -1 }).exec();
  }

  async markConfirmed(orderId: string): Promise<void> {
    await this.orderModel.findByIdAndUpdate(orderId, { status: 'CONFIRMED', rejectionReason: null }).exec();
  }

  async markRejected(orderId: string, reason: string): Promise<void> {
    await this.orderModel.findByIdAndUpdate(orderId, { status: 'REJECTED', rejectionReason: reason }).exec();
  }
}
