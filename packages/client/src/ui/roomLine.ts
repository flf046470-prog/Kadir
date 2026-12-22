/** The line under the round: which room this is, and how many of the others in it are people. */
export function roomLine(code: string, isPrivate: boolean, people: number, bots: number): string {
  const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
  return [`${code}${isPrivate ? ' (private)' : ''}`, count(people, 'player'), ...(bots > 0 ? [count(bots, 'bot')] : [])].join(' · ');
}
