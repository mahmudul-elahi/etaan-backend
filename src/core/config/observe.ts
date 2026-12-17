import { createObserveModule } from '@nestjs/observe';

/** Shared by AppModule (ObserveModule) and main.ts (ObserveInstrument). */
export const { ObserveModule, ObserveInstrument } = createObserveModule();
