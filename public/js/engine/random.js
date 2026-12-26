// The random numbers of .NET's System.Random(seed), reproduced exactly.
// The bots choose between equally good moves with `new Random(botNumber)`, so
// the same generator makes them play like the bots of the original. It also lets
// the tests replay a match of the C# version frame by frame.

const MAX = 0x7fffffff;

export class Random {
  constructor(seed = (Math.random() * MAX) | 0) {
    const s = new Int32Array(56);
    let mj = 161803398 - Math.min(Math.abs(seed), MAX);
    s[55] = mj;
    let mk = 1;
    let ii = 0;
    for (let i = 1; i < 55; i++) {
      ii += 21;
      if (ii >= 55) ii -= 55;
      s[ii] = mk;
      mk = (mj - mk) | 0;
      if (mk < 0) mk += MAX;
      mj = s[ii];
    }
    for (let k = 1; k < 5; k++) {
      for (let i = 1; i < 56; i++) {
        let n = i + 30;
        if (n >= 55) n -= 55;
        s[i] -= s[1 + n];
        if (s[i] < 0) s[i] += MAX;
      }
    }
    this.seedArray = s;
    this.a = 0;
    this.b = 21;
  }

  save() {
    return [this.a, this.b, ...this.seedArray];
  }

  load([a, b, ...seedArray]) {
    this.a = a;
    this.b = b;
    this.seedArray.set(seedArray);
  }

  /** 0 <= result < 1 */
  sample() {
    if (++this.a >= 56) this.a = 1;
    if (++this.b >= 56) this.b = 1;
    let v = this.seedArray[this.a] - this.seedArray[this.b];
    if (v === MAX) v--;
    if (v < 0) v += MAX;
    this.seedArray[this.a] = v;
    return v * (1 / MAX);
  }

  /** 0 <= result < max */
  next(max) {
    return Math.trunc(this.sample() * max);
  }

  /** min <= result < max */
  range(min, max) {
    return Math.trunc(this.sample() * (max - min)) + min;
  }

  element(items) {
    return items[this.next(items.length)];
  }

  shuffle(items) {
    for (let i = 0; i < items.length - 1; i++) {
      const j = this.range(i, items.length);
      if (j !== i) [items[j], items[i]] = [items[i], items[j]];
    }
  }
}

/** Never gives the same number twice in a row: used for levels and songs. */
export class UnrepeatableRandom {
  constructor(random = new Random()) {
    this.random = random;
    this.last = null;
  }

  next(max) {
    if (max <= 1) return 0;
    for (;;) {
      const v = this.random.next(max);
      if (v !== this.last) {
        this.last = v;
        return v;
      }
    }
  }
}
