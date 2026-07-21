export type PriorityComparator<T> = (left: T, right: T) => number;

interface QueueEntry<T> {
  value: T;
  sequence: number;
}

export class PriorityQueue<T> {
  private readonly heap: QueueEntry<T>[] = [];
  private sequence = 0;

  constructor(
    private readonly compare: PriorityComparator<T>,
    private readonly capacity = Number.POSITIVE_INFINITY,
  ) {
    if (capacity !== Number.POSITIVE_INFINITY && (!Number.isInteger(capacity) || capacity < 1)) {
      throw new RangeError("PriorityQueue capacity must be a positive integer");
    }
  }

  get size(): number {
    return this.heap.length;
  }

  push(value: T): void {
    const entry = { value, sequence: this.sequence };
    this.sequence += 1;
    this.heap.push(entry);
    this.siftUp(this.heap.length - 1);

    if (this.heap.length > this.capacity) {
      this.removeWorst();
    }
  }

  pop(): T | undefined {
    const first = this.heap[0];
    const last = this.heap.pop();
    if (first === undefined || last === undefined) {
      return undefined;
    }
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.siftDown(0);
    }
    return first.value;
  }

  toSortedArray(): T[] {
    return [...this.heap].sort((left, right) => this.compareEntries(left, right)).map(
      (entry) => entry.value,
    );
  }

  private compareEntries(left: QueueEntry<T>, right: QueueEntry<T>): number {
    return this.compare(left.value, right.value) || left.sequence - right.sequence;
  }

  private siftUp(startIndex: number): void {
    let index = startIndex;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const entry = this.heap[index]!;
      const parent = this.heap[parentIndex]!;
      if (this.compareEntries(entry, parent) >= 0) {
        return;
      }
      this.heap[index] = parent;
      this.heap[parentIndex] = entry;
      index = parentIndex;
    }
  }

  private siftDown(startIndex: number): void {
    let index = startIndex;
    while (true) {
      const leftIndex = index * 2 + 1;
      const rightIndex = leftIndex + 1;
      let bestIndex = index;

      if (
        leftIndex < this.heap.length &&
        this.compareEntries(this.heap[leftIndex]!, this.heap[bestIndex]!) < 0
      ) {
        bestIndex = leftIndex;
      }
      if (
        rightIndex < this.heap.length &&
        this.compareEntries(this.heap[rightIndex]!, this.heap[bestIndex]!) < 0
      ) {
        bestIndex = rightIndex;
      }
      if (bestIndex === index) {
        return;
      }

      const entry = this.heap[index]!;
      this.heap[index] = this.heap[bestIndex]!;
      this.heap[bestIndex] = entry;
      index = bestIndex;
    }
  }

  private removeWorst(): void {
    let worstIndex = 0;
    for (let index = 1; index < this.heap.length; index += 1) {
      if (this.compareEntries(this.heap[index]!, this.heap[worstIndex]!) > 0) {
        worstIndex = index;
      }
    }

    const last = this.heap.pop()!;
    if (worstIndex >= this.heap.length) {
      return;
    }
    this.heap[worstIndex] = last;
    const parentIndex = Math.floor((worstIndex - 1) / 2);
    if (
      worstIndex > 0 &&
      this.compareEntries(this.heap[worstIndex]!, this.heap[parentIndex]!) < 0
    ) {
      this.siftUp(worstIndex);
    } else {
      this.siftDown(worstIndex);
    }
  }
}
