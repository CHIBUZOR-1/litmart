import { Controller, MessageEvent, Sse, UseGuards } from '@nestjs/common';
import { AccessGuard } from '../auth/guards/access.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { DashboardEventsService } from './dashboard-events.service.js';
import { interval, map, merge, Observable } from 'rxjs';
import { Role, Roles } from '../auth/decorators/roles.decorator.js';

@Controller('dashboard-events')
@UseGuards(AccessGuard, RolesGuard)
@Roles(Role.ADMIN)
export class DashboardEventsController {
    constructor(
        private readonly dashboardEventsService: DashboardEventsService,
    ) {}
    @Sse('stream')
    stream(): Observable<MessageEvent> {
        const dashboardEvents$ = this.dashboardEventsService.events$.pipe(
            map((event) => ({
                type: event.type,
                data: event.data,
            })),
        );
        const heartbeat$ = interval(25_000).pipe(
            map(() => ({
                type: 'heartbeat',
                data: {
                    timestamp: new Date().toISOString(),
                },
            })),
        );

        return merge(dashboardEvents$, heartbeat$);
    }
}
