import { createMemoryStore } from '../../backend/src/lib/db.mjs';
import { reservationSuite } from '../suites/reservations.mjs';

reservationSuite('in-memory store', async () => createMemoryStore());
