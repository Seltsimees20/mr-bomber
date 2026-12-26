// A small behaviour tree: how the monsters and the bots decide what to do.

export const Status = { Invalid: 0, Success: 1, Failure: 2, Running: 3 };

class Node {
  constructor(name) {
    this.name = name;
    this.status = Status.Invalid;
  }

  start() {}

  update() {
    if (this.status !== Status.Running) this.start();
    this.status = this.run();
    return this.status;
  }

  // For online play: the memory of the tree as a flat list of numbers.
  save(out) {
    out.push(this.status);
  }

  load(from) {
    this.status = from.shift();
  }

  /** What it is doing, in words. */
  describe() {
    return this.name;
  }
}

export class Action extends Node {
  /** `wait`: after a success, stay on this node one frame longer. */
  constructor(name, action, wait = false) {
    super(name);
    this.action = action;
    this.wait = wait;
    this.done = false;
  }

  start() {
    this.done = false;
  }

  run() {
    const status = this.action();
    if (status === Status.Success && this.wait && !this.done) {
      this.done = true;
      return Status.Running;
    }
    return status;
  }

  save(out) {
    out.push(this.status, Number(this.done));
  }

  load(from) {
    this.status = from.shift();
    this.done = from.shift() === 1;
  }
}

export class Delay extends Node {
  constructor(delay, name = 'Delay') {
    super(name);
    this.delay = delay;
    this.ticks = 0;
  }

  start() {
    this.ticks = 0;
  }

  run() {
    if (this.ticks > this.delay) return Status.Success;
    this.ticks++;
    return Status.Running;
  }

  save(out) {
    out.push(this.status, this.ticks);
  }

  load(from) {
    this.status = from.shift();
    this.ticks = from.shift();
  }

}

class Composite extends Node {
  constructor(name, children) {
    super(name);
    this.children = children;
    this.index = 0;
  }

  start() {
    this.index = 0;
  }

  /** Runs children in order until one does not return `goOn`. */
  walk(goOn) {
    while (this.index < this.children.length) {
      const status = this.children[this.index].update();
      if (status !== goOn) return status;
      this.index++;
    }
    return goOn;
  }

  save(out) {
    out.push(this.status, this.index);
    for (const child of this.children) child.save(out);
  }

  load(from) {
    this.status = from.shift();
    this.index = from.shift();
    for (const child of this.children) child.load(from);
  }

  describe() {
    return this.children[Math.min(this.index, this.children.length - 1)].describe();
  }
}

/** Does its children one after the other; stops at the first that fails. */
export class Sequence extends Composite {
  run() {
    return this.walk(Status.Success);
  }
}

/** Tries its children one after the other; stops at the first that works. */
export class Selector extends Composite {
  run() {
    return this.walk(Status.Failure);
  }
}

export class Repeater extends Node {
  constructor(child, name = 'Repeat') {
    super(name);
    this.child = child;
  }

  run() {
    this.child.update();
    return Status.Running;
  }

  save(out) {
    out.push(this.status);
    this.child.save(out);
  }

  load(from) {
    this.status = from.shift();
    this.child.load(from);
  }

  describe() {
    return this.child.describe();
  }
}
