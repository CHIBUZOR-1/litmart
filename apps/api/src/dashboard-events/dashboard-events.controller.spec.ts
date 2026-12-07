import { Test, TestingModule } from '@nestjs/testing';
import { DashboardEventsController } from './dashboard-events.controller.js';

describe('DashboardEventsController', () => {
  let controller: DashboardEventsController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DashboardEventsController],
    }).compile();

    controller = module.get<DashboardEventsController>(DashboardEventsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
