// Short guides that explain the maths behind odds, written for people who bet or are thinking
// about it. Rendered to /guides/ by scripts/pages.ts with the same frame as the prediction pages.
// Every number in them is worked out in the text, so a reader can check it.

export interface Guide {
  slug: string;
  title: string;
  /** Shorter heading for the list. */
  short: string;
  description: string;
  body: string;
}

const help = `<p class="note">If betting has stopped being fun, or you bet more than you meant to, free and confidential help is available at <a href="https://www.gamblingtherapy.org/">Gambling Therapy</a> (chat and forums in many languages). Pitchwise uses virtual money only, so you can follow football and make predictions without risking any.</p>`;

export const GUIDES: Guide[] = [
  {
    slug: 'how-odds-work',
    short: 'How odds work',
    title: 'How betting odds work: decimal odds, chances and payouts explained',
    description: 'What decimal odds mean, how to turn any price into a chance, how payouts are worked out, and how fractional and American odds compare. With worked examples.',
    body: `
<h1>How betting odds work</h1>
<p class="lead">A price is two things at once: what you are paid if you are right, and a hidden statement about how likely the bookmaker thinks it is. Once you can read both, every odds screen looks different.</p>

<h2>Decimal odds: what you get back</h2>
<p>Decimal odds, used across Europe and in Pitchwise, tell you how much comes back for every 1 you stake, the stake included. A $10 prediction at 2.50 returns $25 if it wins: $15 profit plus your $10 back. If it loses, you lose the $10.</p>
<ul>
<li>Odds of 1.50 return $15 for $10 (profit $5).</li>
<li>Odds of 2.00 return $20 for $10 (profit $10), "evens".</li>
<li>Odds of 6.00 return $60 for $10 (profit $50).</li>
</ul>

<h2>Turning a price into a chance</h2>
<p>Divide 1 by the price and you get the chance the price implies:</p>
<ul>
<li>2.00 → 1 ÷ 2.00 = 50%</li>
<li>2.50 → 1 ÷ 2.50 = 40%</li>
<li>4.00 → 1 ÷ 4.00 = 25%</li>
<li>1.25 → 1 ÷ 1.25 = 80%</li>
</ul>
<p>And the other way round: if you believe something happens 40% of the time, its fair price is 1 ÷ 0.40 = 2.50. At a fair price you would break even in the long run: 40 wins out of 100 at 2.50 return 40 × 2.50 = 100 stakes, exactly what you put in.</p>

<h2>Why the chances add up to more than 100%</h2>
<p>Try it on a real match. If a bookmaker offers 2.10 for the home win, 3.40 for the draw and 3.60 for the away win, the implied chances are 47.6%, 29.4% and 27.8%. Together they make 104.8%, although one of the three results must happen, so the true total is exactly 100%. The extra 4.8% is the bookmaker's margin, and it is the most important number on the screen. <a href="bookmaker-margin.html">Read how the margin works</a>.</p>

<h2>Fractional and American odds</h2>
<p>British fractional odds show profit against stake: 3/2 means 3 profit for every 2 staked, the same as decimal 2.50. To convert, divide and add 1 (3 ÷ 2 + 1 = 2.50).</p>
<p>American odds use 100 as the base. A plus sign shows the profit on a 100 stake (+150 = decimal 2.50); a minus sign shows what you must stake to win 100 (−200 = decimal 1.50). To convert, +150 → 150 ÷ 100 + 1 = 2.50, and −200 → 100 ÷ 200 + 1 = 1.50.</p>

<h2>Short and long prices</h2>
<p>A "short" price (say 1.30) means a likely result and a small payout; a "long" price (say 9.00) an unlikely one and a big payout. Neither is better value in itself. A price is only good if the real chance is higher than the chance it implies, and since the margin is built into every price, that is rare.</p>

<h2>Try it without money</h2>
<p>On every <a href="../predictions/">match prediction page</a> Pitchwise shows the model's chance next to the fair odds and the app's price, so you can see the gap. In the app you can make the same predictions with virtual dollars and watch what happens over a season.</p>
${help}`,
  },
  {
    slug: 'bookmaker-margin',
    short: 'The bookmaker margin',
    title: 'The bookmaker margin (overround) explained: how bookmakers always win',
    description: 'How bookmakers build a margin into every price, how to calculate it in ten seconds, and what it costs you on every bet. With worked examples.',
    body: `
<h1>The bookmaker margin</h1>
<p class="lead">Bookmakers do not need to know who wins. They make their money from a small cut built into every price, called the margin or overround. Here is how to see it and what it costs.</p>

<h2>A coin flip with a cut</h2>
<p>A fair coin lands heads 50% of the time, so its fair price is 2.00. Offer both heads and tails at 2.00 and, over many flips, the bookmaker breaks even. Offer both at 1.90 instead and something changes:</p>
<ul>
<li>1 ÷ 1.90 = 52.6% for heads and 52.6% for tails, 105.3% in total.</li>
<li>If 100 people stake $10 each on heads and 100 on tails, the bookmaker takes $2,000 and pays out 100 × $19 = $1,900, whatever the coin does.</li>
<li>That $100 (5% of the money staked) is the margin, and it is risk-free.</li>
</ul>

<h2>Working it out for any match</h2>
<p>Add up 1 ÷ price for every possible result. For a match priced 2.10 / 3.40 / 3.60:</p>
<p>1 ÷ 2.10 + 1 ÷ 3.40 + 1 ÷ 3.60 = 0.476 + 0.294 + 0.278 = <b>1.048</b></p>
<p>The book adds up to 104.8%, so the overround is 4.8%. For every 1.048 staked across the three results, 1 is paid back: the bookmaker keeps about 4.6% of all the money (0.048 ÷ 1.048). Typical margins are 3–6% on the result of big matches, 6–10% on goals and handicap lines, and 20–40% or more on correct scores and first goalscorer.</p>

<h2>What it costs you per bet</h2>
<p>Suppose the home team really wins 46% of the time and you are offered 2.10. On average each $10 stake returns 0.46 × 2.10 × $10 = $9.66, a loss of 34 cents a bet. You may win this one, but repeat it 500 times and you can expect to be about $170 down. The margin is like a small tax on every bet, collected on winners and losers alike.</p>

<h2>Why the cut is bigger on fun markets</h2>
<p>A correct score market has dozens of outcomes, and each one carries its own slice of margin, so the total gets large. Players also tend to know less about how likely 3–1 is than about who wins, so the prices can be cut harder without anyone noticing. Bet builders and accumulators work the same way: <a href="accumulators.html">the margin multiplies with every leg</a>.</p>

<h2>See it in Pitchwise</h2>
<p>Pitchwise prices its markets with a margin like a real bookmaker, on purpose: every <a href="../predictions/">prediction page</a> shows the three prices, what they add up to and the fair odds without the cut. Watch your virtual balance over a few weeks and you will see the margin at work, without paying for the lesson.</p>
${help}`,
  },
  {
    slug: 'accumulators',
    short: 'Why accumulators are a bad deal',
    title: 'Why accumulators (parlays) and bet builders are such bad value',
    description: 'How the bookmaker margin multiplies with every leg of an accumulator or bet builder, and how rarely a five-leg acca actually wins. With the numbers.',
    body: `
<h1>Why accumulators are a bad deal</h1>
<p class="lead">Accumulators (parlays) and bet builders are the most popular bets in football, and the most profitable for bookmakers. The reason is simple multiplication.</p>

<h2>Prices multiply, and so does the margin</h2>
<p>In an accumulator the prices of every leg are multiplied together: three legs at 1.80, 2.00 and 1.60 make 1.80 × 2.00 × 1.60 = 5.76. It feels like a bargain, but each leg carries the bookmaker's margin, and the margins multiply too.</p>
<p>Say a single bet gives back 95% of your stake on average (a 5% margin). Then:</p>
<div class="scroll"><table class="tbl"><thead><tr><th>Legs</th><th>Average return</th><th>Average loss</th></tr></thead><tbody>
<tr><th>1</th><td>95.0%</td><td>5.0%</td></tr>
<tr><th>2</th><td>90.3%</td><td>9.8%</td></tr>
<tr><th>4</th><td>81.5%</td><td>18.5%</td></tr>
<tr><th>6</th><td>73.5%</td><td>26.5%</td></tr>
<tr><th>10</th><td>59.9%</td><td>40.1%</td></tr>
</tbody></table></div>
<p class="muted">Average return = 0.95 multiplied by itself once per leg.</p>
<p>A ten-leg accumulator costs you about 40% of every stake on average, eight times as much as a single bet.</p>

<h2>How rarely they land</h2>
<p>Take five favourites that each win 60% of the time. The chance that all five win is 0.6 × 0.6 × 0.6 × 0.6 × 0.6 = 7.8%, roughly once in thirteen weekends. One draw anywhere and the whole slip is lost, which is why "one leg let me down" is the most common accumulator story: with five legs, missing by exactly one is far more likely (26%) than winning.</p>

<h2>Bet builders: the same, hidden</h2>
<p>A bet builder combines markets from one match, like a win, over 2.5 goals and a player to score. These are linked (a team that wins easily usually scores goals), so the bookmaker cannot simply multiply prices; it prices the combination itself, usually with a larger margin than any single market. You also cannot compare the price anywhere else, which makes it hard to see what you are paying.</p>

<h2>Why bookmakers promote them</h2>
<p>Accumulators turn small stakes into large possible wins, which is exciting and makes great adverts. Occasional huge wins get shared everywhere; the many small losses are not. "Acca boosts" and insurance offers usually give back only a small part of the extra margin.</p>

<h2>Try it with virtual money</h2>
<p>Pitchwise has accumulators and a bet builder with the same kind of pricing. Place a few every weekend with virtual dollars and after a month, compare how they did with your single predictions.</p>
${help}`,
  },
  {
    slug: 'why-betting-loses',
    short: 'Why betting loses money',
    title: 'Why sports betting loses money in the long run (even when you know football)',
    description: 'The maths of the house edge, winning streaks, chasing losses and why knowing football is not enough to beat the bookmaker. A plain-English guide.',
    body: `
<h1>Why betting loses money in the long run</h1>
<p class="lead">Most people who bet on football know the game well. Most of them still lose. This is not bad luck; it is how betting is built. Here is why.</p>

<h2>1. Every bet starts behind</h2>
<p>Each price contains the bookmaker's margin (<a href="bookmaker-margin.html">explained here</a>), typically 5% on the result of a big match and much more on fun markets. To break even you do not just need to be right about football; you need to be right <em>more often than the price already expects</em>, by more than the margin, again and again. Bookmakers employ analysts and models that have watched the same matches you have.</p>

<h2>2. Streaks hide the trend</h2>
<p>Take 50-50 bets at 1.90 with $10 stakes, a 5% margin. Each bet loses 50 cents on average, but the results swing by about $9.50 a bet. Over 100 bets you expect to be $50 down, yet the swings are big enough that about three people in ten will be ahead. Many of them will conclude they are good at it. After 1,000 bets the expected loss is $500 and only about one in twenty is still ahead. The margin always wins in the end; the short run just decides who notices.</p>

<h2>3. Knowing your team works against you</h2>
<p>Fans tend to overrate their own team and big clubs in general. Bookmakers know this, and prices on popular teams are often shaded a little shorter, because people will back them anyway. Knowing football well also makes us more confident than we should be: a 65% favourite still fails to win about one match in three.</p>

<h2>4. Chasing losses</h2>
<p>After a loss it is tempting to bet more to "win it back", usually on a match you would not otherwise bet on. That raises the stakes exactly when judgement is worst. It is one of the clearest warning signs of problem gambling.</p>

<h2>5. The gambler's fallacy</h2>
<p>"They have not lost in ten games, they are due a defeat." Each match is its own event; a run of results does not make the next one more or less likely in the way it feels. The same goes for "my accumulator is due".</p>

<h2>6. Winners get limited</h2>
<p>The small number of people who do win long-term usually find their accounts restricted to tiny stakes. Bookmakers can choose their customers, so the game is designed for most players to lose.</p>

<h2>Enjoy football without the losses</h2>
<p>Pitchwise was made to show all of this with numbers instead of money. You get the same markets, live in-play prices and accumulators, with virtual dollars and statistics that show how the margin works on your own predictions. Have a look at today's <a href="../predictions/">predictions</a>, or <a href="../">play now</a>.</p>
${help}`,
  },
];

export function guidesIndexBody(): string {
  return `
<h1>Guides</h1>
<p class="lead">Short, plain-English guides to the maths behind football odds: what prices mean, where the bookmaker's edge hides and why betting loses money in the long run.</p>
<ul class="cards">${GUIDES.map((g) => `<li><a href="${g.slug}.html"><b>${g.short}</b><span>${g.description}</span></a></li>`).join('')}</ul>
${help}`;
}
