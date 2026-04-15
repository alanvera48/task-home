import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsumeMessage } from 'amqplib';
import { RabbitMqService } from '../common/rabbitmq/rabbitmq.service';
import { InventoryService } from '../inventory/inventory.service';

interface OrderCreatedEvent {
  payload: { orderId: string; items: Array<{ sku: string; quantity: number }> };
}

interface OrderCancelledEvent {
  payload: { orderId: string };
}

@Injectable()
export class InventoryEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(InventoryEventsConsumer.name);

  constructor(
    private readonly rabbitMqService: RabbitMqService,
    private readonly inventoryService: InventoryService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitMqService.subscribe(
      'inventory-service.orders',
      ['orders.created', 'orders.cancelled'],
      async (message: ConsumeMessage) => {
        const routingKey = message.fields.routingKey;

        if (routingKey === 'orders.created') {
          const event = this.rabbitMqService.parseMessage<OrderCreatedEvent>(message);
          await this.inventoryService.handleOrderCreated(event);
          this.logger.log(`Processed order.created for ${event.payload.orderId}`);
          return;
        }

        if (routingKey === 'orders.cancelled') {
          const event = this.rabbitMqService.parseMessage<OrderCancelledEvent>(message);
          await this.inventoryService.handleOrderCancelled(event);
          this.logger.log(`Processed order.cancelled for ${event.payload.orderId}`);
        }
      },
    );
  }
}
