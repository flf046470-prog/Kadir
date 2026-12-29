import { describe, expect, it } from 'vitest';

import { voiceFriends } from '../social/SocialClient.js';
import type { AudioSystem } from './AudioSystem.js';
import { VoiceChat } from './VoiceChat.js';

/** Voice with the microphone already open, and what it told whom. */
function open(): { voice: VoiceChat; sent: string[]; rang: string[] } {
  const sent: string[] = [];
  const rang: string[] = [];
  const voice = new VoiceChat({} as AudioSystem, (to, _payload, kind) => void sent.push(`${kind} ${to}`));
  Object.assign(voice as unknown as Record<string, unknown>, {
    enabled: true,
    connectTo: (id: string) => Promise.resolve(void rang.push(id)),
  });
  return { voice, sent, rang };
}

const near = new Map(['friend', 'stranger', 'pest'].map((id, i) => [id, { x: i + 1, y: 0, z: 0 }] as const));
const me = { x: 0, y: 0, z: 0 };

describe('voices from friends only', () => {
  it('rings friends, and tells a stranger once that nobody will', () => {
    const { voice, sent, rang } = open();
    voice.setBlocked(['pest']);
    voice.setOnly(['friend']);
    voice.updatePeers(near, me, 1000);
    voice.updatePeers(near, me, 3000);
    expect(new Set(rang)).toEqual(new Set(['friend']));
    // A block stays silent.
    expect(sent).toEqual(['leave stranger']);
  });

  it('turns a stranger who rings away, and a blocked one without a word', async () => {
    const { voice, sent } = open();
    voice.setBlocked(['pest']);
    voice.setOnly(['friend']);
    await voice.handleSignal('stranger', '{}', 'offer');
    await voice.handleSignal('pest', '{}', 'offer');
    expect(sent).toEqual(['leave stranger']);
    expect(voice.openPeers).toEqual([]);
  });

  it('hangs up on whoever is not in it, and lets anybody near back in afterwards', () => {
    const { voice, sent, rang } = open();
    const closed: string[] = [];
    const inside = voice as unknown as { peers: Map<string, unknown>; closePeer: (id: string) => void };
    inside.peers.set('stranger', {}).set('friend', {});
    inside.closePeer = (id) => void (closed.push(id), inside.peers.delete(id));
    voice.setOnly(['friend']);
    expect([closed, sent]).toEqual([['stranger'], ['leave stranger']]);
    voice.setOnly(null);
    voice.updatePeers(near, me, 1000);
    expect(rang).toEqual(expect.arrayContaining(['stranger', 'pest']));
  });

  it('is friends and party, and nobody before the server has said who they are', () => {
    expect(voiceFriends(null)).toEqual([]);
    const view = { friends: [{ id: 'a' }], party: { members: [{ id: 'b' }] } } as unknown as Parameters<typeof voiceFriends>[0];
    expect(voiceFriends(view)).toEqual(['a', 'b']);
  });
});
