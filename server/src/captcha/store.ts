/** Expiring storage with a hard cap; live entries are never evicted to make room. */
export class ExpiringStore<T extends { expiresAt: number }> {
  private readonly entries = new Map<string, T>();
  constructor(private readonly capacity: number, private readonly now: () => number) {}
  get size() { return this.entries.size; }
  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value && value.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return value;
  }
  set(key: string, value: T): boolean {
    if (!this.entries.has(key) && this.entries.size >= this.capacity) this.prune();
    if (!this.entries.has(key) && this.entries.size >= this.capacity) return false;
    this.entries.set(key, value);
    return true;
  }
  delete(key: string) { this.entries.delete(key); }
  prune() {
    const now = this.now();
    for (const [key, value] of this.entries) {
      if (value.expiresAt <= now) this.entries.delete(key);
    }
  }
}
