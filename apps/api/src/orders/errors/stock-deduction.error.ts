export class StockDeductionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'StockDeductionError';
    }
}