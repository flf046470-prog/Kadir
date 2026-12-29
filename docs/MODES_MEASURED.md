# Every mode, played by six bots

`node_modules/.bin/tsx scripts/measure-modes.ts 8`: eight rounds of each mode on each map, the mix of bots a room gets, on
their arms. Before is `2b53508`, after is the commit that brought this file, 29 December 2026. This is bots, on a desk; a round of people is not
measured by it. The seventeenth mode, the Training Room, has no clock and no winner, so it is not here.

*Happens* is catches a minute, or what stands for one: a goal, a checkpoint, a knock-out, a shot that lands in The Hunt; in King of the
Hill, seconds somebody held it alone. *Quiet* is the longest wait for one. *Stuck* is bot-seconds spent pushing at something.

| Mode | Map | Lasts (s) | Happens / min | Quiet (s) | Stuck |
|---|---|---:|---:|---:|---:|
| kangaroo-chase | jungle | 240 → 240 of 240 | 6.1 → 7.7 | 71 → 60 | 4.0% → 1.1% |
| kangaroo-chase | glacier | 240 → 240 of 240 | 5.7 → 6.3 | 79 → 77 | 5.8% → 1.6% |
| kangaroo-chase | outback | 240 → 240 of 240 | 8.9 → 12.5 | 49 → 27 | 2.1% → 1.9% |
| infection | jungle | 110 → 139 of 180 | 2.2 → 1.6 | 47 → 83 | 0.8% → 1.0% |
| infection | glacier | 108 → 92 of 180 | 2.2 → 2.6 | 58 → 39 | 7.1% → 2.6% |
| infection | outback | 159 → 141 of 180 | 1.5 → 1.6 | 90 → 84 | 1.0% → 1.3% |
| boxing | jungle | 180 → 180 of 180 | 8.0 → 9.4 | 24 → 19 | 0.0% → 0.0% |
| boxing | glacier | 180 → 180 of 180 | 7.3 → 9.4 | 30 → 47 | 0.0% → 0.0% |
| boxing | outback | 180 → 180 of 180 | 10.2 → 10.0 | 18 → 17 | 0.0% → 0.0% |
| hunt | jungle | 206 → 189 of 240 | 3.7 → 4.1 | 88 → 71 | 1.2% → 0.8% |
| hunt | glacier | 212 → 186 of 240 | 2.9 → 4.4 | 120 → 62 | 3.1% → 1.8% |
| hunt | outback | 198 → 178 of 240 | 3.6 → 4.4 | 92 → 83 | 4.4% → 1.8% |
| duel | jungle | 177 → 149 of 300 | 2.1 → 3.0 | 66 → 38 | 0.9% → 0.7% |
| duel | glacier | 179 → 135 of 300 | 3.0 → 3.1 | 60 → 43 | 4.8% → 1.8% |
| duel | outback | 183 → 187 of 300 | 3.0 → 2.5 | 60 → 69 | 1.2% → 2.6% |
| freeze-tag | jungle | 210 → 177 of 210 | 0.5 → 1.4 | 152 → 61 | 3.3% → 1.0% |
| freeze-tag | glacier | 210 → 114 of 210 | 0.6 → 3.0 | 166 → 39 | 1.7% → 2.4% |
| freeze-tag | outback | 210 → 150 of 210 | 0.6 → 1.8 | 142 → 78 | 3.6% → 1.1% |
| hill | jungle | 240 → 240 of 240 | 33.8 → 35.0 | 64 → 55 | 0.6% → 0.7% |
| hill | glacier | 240 → 240 of 240 | 37.7 → 14.6 | 63 → 48 | 2.3% → 0.5% |
| hill | outback | 240 → 240 of 240 | 40.3 → 35.3 | 44 → 46 | 6.1% → 4.7% |
| parkour | jungle | 300 → 299 of 300 | 8.5 → 9.5 | 87 → 60 | 5.5% → 5.7% |
| parkour | glacier | 300 → 300 of 300 | 5.5 → 6.9 | 87 → 67 | 2.3% → 7.4% |
| parkour | outback | 257 → 209 of 300 | 11.9 → 15.0 | 55 → 42 | 14.1% → 11.3% |
| roo-ball | jungle | 240 → 240 of 240 | 4.0 → 3.9 | 52 → 50 | 0.0% → 0.0% |
| roo-ball | glacier | 240 → 240 of 240 | 3.1 → 2.3 | 46 → 70 | 0.0% → 0.0% |
| roo-ball | outback | 240 → 240 of 240 | 2.8 → 2.8 | 67 → 65 | 0.0% → 0.0% |
| cage-fight | jungle | 300 → 300 of 300 | 7.0 → 6.7 | 48 → 56 | 0.0% → 0.7% |
| cage-fight | glacier | 300 → 300 of 300 | 7.0 → 7.2 | 51 → 53 | 0.0% → 1.0% |
| cage-fight | outback | 300 → 300 of 300 | 7.2 → 7.0 | 43 → 54 | 0.0% → 0.5% |
| last-roo | jungle | 300 → 300 of 300 | 6.1 → 5.4 | 52 → 61 | 0.1% → 0.9% |
| last-roo | glacier | 300 → 300 of 300 | 6.5 → 6.1 | 33 → 47 | 0.0% → 1.2% |
| last-roo | outback | 300 → 300 of 300 | 6.3 → 6.2 | 42 → 43 | 0.0% → 0.8% |
| mob-brawl | jungle | 300 → 300 of 300 | 7.9 → 8.0 | 23 → 18 | 0.0% → 0.9% |
| mob-brawl | glacier | 300 → 300 of 300 | 7.8 → 7.6 | 25 → 23 | 0.0% → 1.6% |
| mob-brawl | outback | 300 → 300 of 300 | 7.9 → 7.8 | 19 → 18 | 0.2% → 1.2% |
| cannonball | jungle | 150 → 150 of 150 | 24.1 → 24.1 | 9 → 9 | 17.9% → 17.9% |
| cannonball | glacier | 150 → 150 of 150 | 6.0 → 5.1 | 36 → 32 | 20.5% → 18.0% |
| cannonball | outback | 150 → 150 of 150 | 6.8 → 6.9 | 28 → 24 | 25.1% → 23.2% |
| croc-crossing | jungle | 64 → 79 of 200 | 2.9 → 2.5 | 36 → 33 | 5.6% → 2.5% |
| croc-crossing | glacier | 58 → 92 of 200 | 3.7 → 2.1 | 29 → 41 | 15.2% → 3.2% |
| croc-crossing | outback | 62 → 76 of 200 | 3.6 → 2.8 | 29 → 35 | 6.9% → 2.4% |
| bunyip | jungle | 147 → 138 of 150 | 1.2 → 1.5 | 75 → 70 | 4.5% → 0.5% |
| bunyip | glacier | 150 → 117 of 150 | 1.3 → 1.9 | 71 → 45 | 2.8% → 2.0% |
| bunyip | outback | 147 → 149 of 150 | 1.2 → 1.2 | 75 → 102 | 3.3% → 1.8% |
| night-haul | jungle | 225 → 229 of 240 | 14.8 → 15.4 | 20 → 20 | 15.9% → 16.0% |
| night-haul | glacier | 235 → 158 of 240 | 20.9 → 24.7 | 13 → 11 | 1.5% → 1.8% |
| night-haul | outback | 196 → 194 of 240 | 24.0 → 22.6 | 13 → 14 | 3.5% → 4.2% |

The three thinnest were Freeze Tag (a catch every two minutes, and nobody ever caught everybody), The Hunt (quiet for up to two minutes)
and Croc Crossing (over in a third of its time). In King of the Hill on the glacier fewer points are scored because
everybody now gets there, and a contested ring scores nobody.

Still thin: Infection on the glacier ends early. It had come
down to 47 s when the chaser still began in the ring with everybody else; it begins at the edge now. Croc Crossing is over in under
half its time. Cannonball's and Night Haul's *stuck* was as high before, and has not been looked into.
