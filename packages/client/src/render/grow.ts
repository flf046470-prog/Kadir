import * as THREE from 'three';

/** Numbers for a geometry whose length nobody knows yet, kept as the GPU wants them from the start. */
export class Floats {
  length = 0;
  private data = new Float32Array(3072);

  private room(n: number): void {
    if (this.length + n <= this.data.length) return;
    const next = new Float32Array(this.data.length * 2);
    next.set(this.data);
    this.data = next;
  }

  push(a: number): void {
    this.room(1);
    this.data[this.length++] = a;
  }

  push2(a: number, b: number): void {
    this.room(2);
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.length += 2;
  }

  push3(a: number, b: number, c: number): void {
    this.room(3);
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }

  attribute(itemSize: number): THREE.BufferAttribute {
    return new THREE.BufferAttribute(this.data.slice(0, this.length), itemSize);
  }
}

/** Corners of triangles, likewise. */
export class Corners {
  length = 0;
  private data = new Uint32Array(3072);
  private most = 0;

  push(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
    this.most = Math.max(this.most, a, b, c);
  }

  /** Half the size where the numbers allow it (65535 itself is a mark, not a corner). */
  attribute(): THREE.BufferAttribute {
    return new THREE.BufferAttribute(this.most >= 65535 ? this.data.slice(0, this.length) : new Uint16Array(this.data.subarray(0, this.length)), 1);
  }
}
