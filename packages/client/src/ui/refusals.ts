/**
 * Why the server would not let somebody into a room, in words for them.
 *
 * `code` is the server's (`gateway.ts`); `said` is what it sent beside it, which for some is a
 * sentence already and for others the name of a rule.
 */
export function joinRefusal(code: string, said: string): string {
  switch (said) {
    case 'not-found':
      return 'There is no room with that code. Check it with whoever sent it: a room closes when everybody has left.';
    case 'bad-code':
      return 'That is not a room code. They look like KANG-7F3K.';
    case 'full':
      return 'That room is full.';
    case 'no-capacity':
      return 'The server has no room for another game right now. Try again in a minute.';
    case 'full-game':
      return 'That game is part of the full game. A friend who has it can bring you in with their room code.';
    case 'unknown-mode':
      return 'The server does not have that game mode. Reload the page to get the newest version.';
    default:
      // A sentence written by the server (a moderator's removal) is for the player as it is.
      return said.includes(' ') ? said : `The server would not let you in (${code}).`;
  }
}
