import { Test, TestingModule } from '@nestjs/testing';
import { DashboardEventsService } from './dashboard-events.service.js';

describe('DashboardEventsService', () => {
  let service: DashboardEventsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [DashboardEventsService],
    }).compile();

    service = module.get<DashboardEventsService>(DashboardEventsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
