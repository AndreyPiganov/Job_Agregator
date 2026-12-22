import { availableParallelism, totalmem } from 'node:os';

// Keep two interactive slots and 30% of host RAM for the rest of the stack.
export function publicCapacity(cpu, hostBytes, containerBytes) {
  const budget = Math.min(hostBytes * 0.7, containerBytes || hostBytes);
  const memorySlots = Math.floor(budget / (832 * 1024 ** 2)) - 2;
  return Math.max(1, Math.min(8, cpu - 2, memorySlots));
}

export function browserCapacity() {
  return publicCapacity(availableParallelism(), totalmem(), process.constrainedMemory());
}

export function createPublicPool(limit) {
  let used = 0;
  return {
    limit,
    acquire() {
      if (used >= limit) return null;
      used++;
      let released = false;
      return () => {
        if (!released) used--;
        released = true;
      };
    },
  };
}
