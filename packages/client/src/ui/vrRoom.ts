import type { RoomRules } from '@kc/core';
import type { VrButton } from './VRPanels.js';

const ROWS = [
  { id: 'bots', label: 'Bots make up the numbers', steps: [['off', 'No bots'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] },
  { id: 'gravity', label: 'Gravity', steps: [['normal', 'Normal'], ['low', 'Low'], ['moon', 'Moon']] },
  { id: 'speed', label: 'Speed', steps: [['normal', 'Normal'], ['fast', 'Fast'], ['faster', 'Very fast']] },
] as const;

/**
 * A room for friends, made in the headset.
 *
 * It could only be made on the page. Two friends in one also had nobody else to chase, so bots are on to begin
 * with; and the pull of the ground and the speed are theirs to change, as the same for everybody in it.
 */
export class VrRoom {
  readonly rules: RoomRules = { bots: 'medium', gravity: 'normal', speed: 'normal' };

  content(playing: string): { title: string; subtitle: string; body: string; buttons: VrButton[] } {
    const plain = this.rules.gravity === 'normal' && this.rules.speed === 'normal';
    return {
      title: 'Private room',
      subtitle: playing,
      body: `Friends come in from their Friends panel, or with the room's code.${plain ? '' : ' With this gravity or speed nothing is earned and no record counts.'}`,
      buttons: [
        { id: 'open', label: 'Open the room', sign: 'warn' },
        ...ROWS.map((row): VrButton => ({ id: row.id, label: row.label, value: row.steps.find(([is]) => is === this.rules[row.id])![1], sign: 'rule' })),
        { id: 'back', label: 'Back' },
      ],
    };
  }

  choose(id: string): 'open' | 'back' | 'changed' {
    if (id === 'open' || id === 'back') return id;
    const row = ROWS.find((r) => r.id === id);
    if (row) {
      const at = row.steps.findIndex(([is]) => is === this.rules[row.id]);
      Object.assign(this.rules, { [row.id]: row.steps[(at + 1) % row.steps.length]![0] });
    }
    return 'changed';
  }
}
