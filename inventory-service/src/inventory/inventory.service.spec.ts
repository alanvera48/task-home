import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { InventoryService } from './inventory.service';
import { StockItem } from './stock.schema';
import { Reservation } from './reservation.schema';
import { RabbitMqService } from '../common/rabbitmq/rabbitmq.service';

// Helper: wraps a value in a Mongoose-like query object with .exec()
const query = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });

const mockSession = {
  withTransaction: jest.fn().mockImplementation(async (fn: () => Promise<void>) => fn()),
  endSession: jest.fn().mockResolvedValue(undefined),
};

const mockStockModel = {
  findOneAndUpdate: jest.fn(),
  db: { startSession: jest.fn().mockResolvedValue(mockSession) },
};

const mockReservationModel = {
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  create: jest.fn().mockResolvedValue(undefined),
};

const mockRabbitMqService = {
  publish: jest.fn().mockResolvedValue(undefined),
};

const ORDER_ID = 'order-123';
const ITEMS = [
  { sku: 'TSHIRT-M', quantity: 2 },
  { sku: 'SNEAKERS-42', quantity: 1 },
];

const orderCreatedEvent = { payload: { orderId: ORDER_ID, items: ITEMS } };
const orderCancelledEvent = { payload: { orderId: ORDER_ID } };

describe('InventoryService', () => {
  let service: InventoryService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: getModelToken(StockItem.name), useValue: mockStockModel },
        { provide: getModelToken(Reservation.name), useValue: mockReservationModel },
        { provide: RabbitMqService, useValue: mockRabbitMqService },
      ],
    }).compile();

    service = module.get<InventoryService>(InventoryService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('handleOrderCreated', () => {
    it('reserves stock and publishes InventoryReserved when all items have sufficient stock', async () => {
      mockReservationModel.findOne
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query(null));

      mockStockModel.findOneAndUpdate
        .mockReturnValueOnce(query({ sku: 'TSHIRT-M', availableQuantity: 48 }))
        .mockReturnValueOnce(query({ sku: 'SNEAKERS-42', availableQuantity: 29 }));

      await service.handleOrderCreated(orderCreatedEvent);

      expect(mockReservationModel.create).toHaveBeenCalledWith(
        [{ orderId: ORDER_ID, status: 'RESERVED', items: ITEMS }],
        expect.objectContaining({ session: mockSession }),
      );
      expect(mockRabbitMqService.publish).toHaveBeenCalledWith(
        'inventory.reserved',
        expect.objectContaining({ payload: { orderId: ORDER_ID } }),
      );
    });

    it('publishes InventoryRejected when a single item has insufficient stock', async () => {
      mockReservationModel.findOne
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query(null));

      mockStockModel.findOneAndUpdate.mockReturnValueOnce(query(null));

      await service.handleOrderCreated({
        payload: { orderId: ORDER_ID, items: [{ sku: 'TSHIRT-M', quantity: 999 }] },
      });

      expect(mockReservationModel.create).toHaveBeenCalledWith(
        [{ orderId: ORDER_ID, status: 'FAILED', items: expect.any(Array) }],
        expect.objectContaining({ session: mockSession }),
      );
      expect(mockRabbitMqService.publish).toHaveBeenCalledWith(
        'inventory.rejected',
        expect.objectContaining({ payload: { orderId: ORDER_ID, reason: 'INSUFFICIENT_STOCK' } }),
      );
    });

    it('publishes InventoryRejected when the second of two items has insufficient stock', async () => {
      mockReservationModel.findOne
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query(null));

      mockStockModel.findOneAndUpdate
        .mockReturnValueOnce(query({ sku: 'TSHIRT-M', availableQuantity: 48 }))
        .mockReturnValueOnce(query(null));

      await service.handleOrderCreated(orderCreatedEvent);

      expect(mockReservationModel.create).toHaveBeenCalledWith(
        [{ orderId: ORDER_ID, status: 'FAILED', items: ITEMS }],
        expect.objectContaining({ session: mockSession }),
      );
      expect(mockRabbitMqService.publish).toHaveBeenCalledWith(
        'inventory.rejected',
        expect.objectContaining({ payload: { orderId: ORDER_ID, reason: 'INSUFFICIENT_STOCK' } }),
      );
    });

    it('re-publishes InventoryReserved without touching the DB when reservation already exists as RESERVED', async () => {
      mockReservationModel.findOne.mockReturnValueOnce(
        query({ status: 'RESERVED', orderId: ORDER_ID }),
      );

      await service.handleOrderCreated(orderCreatedEvent);

      expect(mockStockModel.db.startSession).not.toHaveBeenCalled();
      expect(mockReservationModel.create).not.toHaveBeenCalled();
      expect(mockRabbitMqService.publish).toHaveBeenCalledWith(
        'inventory.reserved',
        expect.objectContaining({ payload: { orderId: ORDER_ID } }),
      );
    });

    it('re-publishes InventoryRejected without touching the DB when reservation already exists as FAILED', async () => {
      mockReservationModel.findOne.mockReturnValueOnce(
        query({ status: 'FAILED', orderId: ORDER_ID }),
      );

      await service.handleOrderCreated(orderCreatedEvent);

      expect(mockStockModel.db.startSession).not.toHaveBeenCalled();
      expect(mockRabbitMqService.publish).toHaveBeenCalledWith(
        'inventory.rejected',
        expect.objectContaining({ payload: { orderId: ORDER_ID, reason: 'INSUFFICIENT_STOCK' } }),
      );
    });

    it('does nothing when reservation already exists as RELEASED', async () => {
      mockReservationModel.findOne.mockReturnValueOnce(
        query({ status: 'RELEASED', orderId: ORDER_ID }),
      );

      await service.handleOrderCreated(orderCreatedEvent);

      expect(mockStockModel.db.startSession).not.toHaveBeenCalled();
      expect(mockRabbitMqService.publish).not.toHaveBeenCalled();
    });
  });

  describe('handleOrderCancelled', () => {
    it('releases stock and marks reservation as RELEASED when it was RESERVED', async () => {
      const reservedReservation = {
        orderId: ORDER_ID,
        status: 'RESERVED',
        items: ITEMS,
      };

      mockReservationModel.findOneAndUpdate.mockReturnValueOnce(query(reservedReservation));
      mockStockModel.findOneAndUpdate
        .mockReturnValueOnce(query({ sku: 'TSHIRT-M' }))
        .mockReturnValueOnce(query({ sku: 'SNEAKERS-42' }));

      await service.handleOrderCancelled(orderCancelledEvent);

      expect(mockReservationModel.findOneAndUpdate).toHaveBeenCalledWith(
        { orderId: ORDER_ID, status: 'RESERVED' },
        { $set: { status: 'RELEASED' } },
        expect.objectContaining({ session: mockSession, new: false }),
      );

      expect(mockStockModel.findOneAndUpdate).toHaveBeenCalledTimes(ITEMS.length);
      expect(mockStockModel.findOneAndUpdate).toHaveBeenCalledWith(
        { sku: 'TSHIRT-M' },
        { $inc: { availableQuantity: 2, reservedQuantity: -2 } },
        expect.objectContaining({ session: mockSession }),
      );
    });

    it('does not touch stock when reservation is already RELEASED (idempotent)', async () => {
      mockReservationModel.findOneAndUpdate.mockReturnValueOnce(query(null));

      await service.handleOrderCancelled(orderCancelledEvent);

      expect(mockStockModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('does nothing when no reservation exists for the order', async () => {
      mockReservationModel.findOneAndUpdate.mockReturnValueOnce(query(null));

      await service.handleOrderCancelled(orderCancelledEvent);

      expect(mockStockModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });
});
