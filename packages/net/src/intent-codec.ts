import type { InputIntent } from '@kc/core';
import { createHandIntent, createIntent } from '@kc/core';
import { ByteReader, ByteWriter, dequantize, quantize } from './binary.js';
import { ANGLE_SCALE, HAND_SCALE, MsgType, WALK_SCALE } from './constants.js';

const WALKING = 4;

/** An intent as the server will read it: what a client has to predict with to agree with it. */
export function asSent(intent: InputIntent, out = createIntent()): InputIntent {
  return decodeIntent(encodeIntent(intent), out);
}

/**
 * Intent frame: 16 bytes without hands, 23 with one hand tracked, 30 with both; 2 more while the
 * player is walking about their room.
 *
 * Each tracked hand is 3 × i16 of position plus one grip byte. It used to carry three more i16s
 * of velocity, which no gameplay code on either side ever read — measured at 46 % of a hand's
 * payload and 29 % of a VR player's upstream at 72 Hz, decoded and discarded. `HandIntent`'s own
 * comment says why it must stay gone. Removing it changed this fixed-layout frame, which is what
 * `PROTOCOL_VERSION` is for: unlike `Buttons.Interact`, whose removed bit could be left as a hole
 * in a mask, a binary frame has no way to leave a gap that old and new readers both agree on.
 */
export function encodeIntent(intent: InputIntent): Uint8Array {
  const w = new ByteWriter(32);
  w.u8(MsgType.Intent);
  w.u32(intent.tick);
  w.i8(Math.round(intent.moveX * 127));
  w.i8(Math.round(intent.moveZ * 127));
  w.i16(quantize(intent.lookYaw, ANGLE_SCALE));
  w.i16(quantize(intent.lookPitch, ANGLE_SCALE));
  w.u16(intent.buttons);
  w.u8(Math.round(Math.max(0, Math.min(2.55, intent.headHeight)) * 100));
  // One byte of mic loudness. 1/255 precision is far finer than a jaw can show, and it costs
  // less than the float it replaces.
  w.u8(Math.round(Math.max(0, Math.min(1, intent.voice)) * 255));

  let mask = 0;
  if (intent.hands) {
    if (intent.hands[0].tracked) mask |= 1;
    if (intent.hands[1].tracked) mask |= 2;
  }
  const walkX = Math.round(intent.walkX * WALK_SCALE);
  const walkZ = Math.round(intent.walkZ * WALK_SCALE);
  if (mask !== 0 && (walkX !== 0 || walkZ !== 0)) mask |= WALKING;
  w.u8(mask);
  if (mask & WALKING) {
    w.i8(walkX);
    w.i8(walkZ);
  }

  if (intent.hands) {
    for (let i = 0; i < 2; i++) {
      if ((mask & (1 << i)) === 0) continue;
      const hand = intent.hands[i];
      if (!hand) continue;
      w.i16(quantize(hand.pos.x, HAND_SCALE));
      w.i16(quantize(hand.pos.y, HAND_SCALE));
      w.i16(quantize(hand.pos.z, HAND_SCALE));
      w.u8(Math.round(hand.grip * 255));
    }
  }
  return w.finish();
}

export function decodeIntent(data: Uint8Array, out: InputIntent): InputIntent {
  const r = new ByteReader(data);
  const type = r.u8();
  if (type !== MsgType.Intent) throw new Error(`not an intent frame: ${type}`);
  out.tick = r.u32();
  out.moveX = r.i8() / 127;
  out.moveZ = r.i8() / 127;
  out.lookYaw = dequantize(r.i16(), ANGLE_SCALE);
  out.lookPitch = dequantize(r.i16(), ANGLE_SCALE);
  out.buttons = r.u16();
  out.headHeight = r.u8() / 100;
  out.voice = r.u8() / 255;

  const mask = r.u8();
  out.walkX = mask & WALKING ? r.i8() / WALK_SCALE : 0;
  out.walkZ = mask & WALKING ? r.i8() / WALK_SCALE : 0;
  if (mask === 0) {
    out.hands = null;
    return out;
  }
  if (!out.hands) out.hands = [createHandIntent(), createHandIntent()];
  for (let i = 0; i < 2; i++) {
    const hand = out.hands[i];
    if (!hand) continue;
    if ((mask & (1 << i)) === 0) {
      hand.tracked = false;
      hand.grip = 0;
      continue;
    }
    hand.tracked = true;
    hand.pos.x = dequantize(r.i16(), HAND_SCALE);
    hand.pos.y = dequantize(r.i16(), HAND_SCALE);
    hand.pos.z = dequantize(r.i16(), HAND_SCALE);
    hand.grip = r.u8() / 255;
  }
  return out;
}
