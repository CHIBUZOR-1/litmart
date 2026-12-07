import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

export type DashboardEventType =
    | 'order.created'
    | 'order.cancelled'
    | 'order.expired'
    | 'order.status_updated'
    | 'payment.successful'
    | 'payment.failed'
    | 'payment.reconciliation_required';

export interface DashboardEvent {
    type: DashboardEventType;
    data: {
        orderId?: string;
        orderNumber?: string;
        paymentId?: string;
        reference?: string | null;
        amount?: string;
        currency?: string;
        status?: string;
        timestamp: string;
    };
}

@Injectable()
export class DashboardEventsService {
    private readonly eventsSubject = new Subject<DashboardEvent>();

    readonly events$ = this.eventsSubject.asObservable();

    publish(event: DashboardEvent): void {
        this.eventsSubject.next(event);
    }
}
