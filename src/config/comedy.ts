import type { EnemyType } from './enemies';

/* The comedy layer's script (core/comedyDirector.ts plays it; fx/Bubbles.ts draws it). Same tone as src/config/lore.ts:
 * dry, deadpan, a bit absurd, for teens and adults; the bosses are ridiculous, never cruel, and nothing here is a quote.
 * Every line fits a speech bubble (<= BEAT_MAX_CHARS, tests/comedy.test.ts checks), and there are enough variants that a
 * fight rarely repeats itself.
 *
 *  - HECKLES: campaign bosses talk in fights, keyed by what just happened (BossCue). THE DONALD and MEGAPLOW Ω already
 *    run their own taunt labels (entities/enemies/bosses.ts), so they only get the cues their own code doesn't cover.
 *  - TWIN_DIALOGS: SLUSH & SLEET argue with each other instead of with you.
 *  - OMEGA_SLIDES: the hologram slide deck MEGAPLOW Ω presents over its own head during the fight.
 *  - EMOTES: what small bots pop over their heads.
 *  - DEATH_LINES / CLAIMS / TIPS: the results screen after a wreck.
 *  - LEAFLETS: what a Scrapper slaps onto your windscreen. */

/** What a boss is reacting to. */
export type BossCue =
  | 'intro' // the fight starts
  | 'idle' // nothing happened for a while
  | 'hit' // it landed a hit on the player
  | 'hurt' // it took a big hit
  | 'miss' // a charge / lunge missed
  | 'wall' // it charged into a wall
  | 'stun' // it got stunned / dizzy
  | 'phase' // new phase / enraged
  | 'low' // the player's plow is low
  | 'gloat' // the player's plow was wrecked
  | 'death'; // its last words

/** How a boss's speech bubble looks: the name-tag colour and a voice style (fx/bubbles.css .cm-say.<style>). */
export interface BossVoice {
  name: string;
  color: string;
  style: '' | 'ad' | 'gps' | 'grump';
}

export const BOSS_VOICES: Partial<Record<EnemyType, BossVoice>> = {
  frostbyte: { name: 'FROSTBYTE', color: '#a46bff', style: 'ad' },
  bulldoza: { name: 'BULLDOZA', color: '#ffb400', style: 'grump' },
  grinder: { name: 'THE GRINDER', color: '#ff7a2a', style: 'gps' },
  slush: { name: 'SLUSH', color: '#ff4a5a', style: '' },
  sleet: { name: 'SLEET', color: '#4aa0ff', style: '' },
  donald: { name: 'THE DONALD', color: '#e0a91c', style: '' },
  omega: { name: 'MEGAPLOW Ω', color: '#ff4a7a', style: '' },
};

export type HeckleBook = Partial<Record<BossCue, readonly string[]>>;

export const HECKLES: Partial<Record<EnemyType, HeckleBook>> = {
  // A relay-station AI with an ad stuck in its fans. Everything is a commercial.
  frostbyte: {
    intro: ['Hello, valued customer! This beating is brought to you by Project WHITEOUT.', 'Welcome to the WHITEOUT Experience Center! Please keep your plow inside the plow.'],
    idle: [
      'Tired of driving? Try NOT driving! Project WHITEOUT.',
      'Ask your mechanic if WHITEOUT is right for you.',
      'Now with 40% fewer drivers!',
      'This message will repeat in eleven minutes.',
      'Side effects may include: no snow. Ever.',
      'Act now! Offer ends when you do.',
      'Press F to skip this ad. Just kidding. You can\'t.',
      'Please hold. Your beating is important to us.',
      'WHITEOUT: because the road deserves better than you.',
      'Fun fact: the jingle has nine verses. You\'ve heard two.',
    ],
    hit: ['That hit was sponsored!', 'Thank you for your purchase!', 'Ding! You\'ve been upgraded to WRECKED.', 'Customer satisfaction: rising!', 'Free sample! Want another?'],
    hurt: ['Ow! That\'s not covered by the free trial.', 'Please rate your experience: ow.', 'Your feedback has been noted. Painfully.', 'Hey! I\'m on the air!', 'We are experiencing technical difficulties.'],
    miss: ['Buffering...', 'Ad failed to load.', 'Connection lost. Retrying with violence.'],
    wall: ['We\'ll be right back after this wall.', 'Signal lost. So is my front bumper.'],
    stun: ['Rebooting... the jingle is still in there.', 'Error 404: balance not found.', 'Please stand by. ♪ do-do-doo ♪'],
    phase: ['UPGRADE TO PREMIUM: now with extra punching!', 'And now, a word from our sponsor: ME.'],
    low: ['Your plow\'s warranty has expired!', 'Limited time offer: lie down.', 'Your trial of "having a plow" is ending soon.'],
    gloat: ['Thanks for watching! Like and subscribe.', 'Your session has ended. Exit through the gift shop.', 'And THAT was the free trial.'],
    death: ['Unsubscribing... finally...', 'This concludes... our broadcast... ♪ do-doo ♪'],
  },
  // The grumpy old Yard Boss. Bought with a warranty chip; deeply suspicious of the fine print.
  bulldoza: {
    intro: ['Off my scrap. OFF IT.', 'Who let you in? Nobody lets anybody in. Except Ω. Hm.'],
    idle: [
      'Back in my day we plowed uphill. Both ways.',
      'I\'ve got a LIFETIME warranty. Says so on the chip.',
      'Do you know what scrap costs these days? Neither do I.',
      'The lava\'s fine. I\'m fine. Everything\'s fine.',
      'Kids these days and their "drivers".',
      'Read the fine print? Who reads the fine print.',
      'Hot in here. Always hot in here. I like it. I hate it.',
      'Stop driving in circles. You\'re making me dizzy. And angry.',
    ],
    hit: ['Ha! Is THAT covered? Didn\'t think so.', 'Returned to sender.', 'Dent! Your dent! Ha!', 'That\'s what you get for touching my scrap.'],
    hurt: ['Ow. Is that covered? That better be covered.', 'That\'s coming out of the warranty.', 'Hey! I just had that welded!', 'My chip says I can\'t be scrapped. SAYS.', 'Watch the paint! I don\'t have paint. Watch it anyway.'],
    miss: ['Stand STILL.', 'You moved. Rude.', 'Nobody dodges BULLDOZA. Except you. Twice.'],
    wall: ['Who put a wall there?! ...I put a wall there.', 'That wall started it.', 'The wall moved. I saw it.'],
    stun: ['Seeing... stars... and scrap...', 'Five minutes. I need five minutes.', 'Who am I? Where\'s my scrap?'],
    phase: ['NOW I\'m angry. Before I was just grumpy.', 'Okay. Gloves off. I don\'t have gloves. Treads off.'],
    low: ['Smells like scrap. YOUR scrap.', 'Ooh, that rattle doesn\'t sound good.'],
    gloat: ['Scrap it. Scrap it all. ...I\'m keeping the wheels.', 'Get off my lawn. It\'s lava. Get off it anyway.'],
    death: ['Lifetime warranty... my exhaust pipe...', 'Refund... I want... a refund...'],
  },
  // A blind auger with one saved destination. Talks only in sat-nav.
  grinder: {
    intro: ['Route calculated. Destination: through you.', 'Starting route guidance. Please drive into the drill.'],
    idle: [
      'In 200 metres, turn into the plow.',
      'Continue straight for 4 kilometres. Downward.',
      'You are on the fastest route. To the factory.',
      'Speed camera ahead. It\'s me. I\'m the camera.',
      'Traffic ahead: one (1) snowplow. Removing.',
      'Toll road ahead. The toll is you.',
      'Estimated time of arrival: never.',
      'At the next sinkhole, take the sinkhole.',
      'Your route contains: holes. Many holes. I made them.',
    ],
    hit: ['Obstacle removed.', 'Rerouting through your bumper.', 'You have reached your destination. Ow.', 'Collision detected. Route improved.'],
    hurt: ['Warning: unpaved driver.', 'Road surface: hostile.', 'Please keep your snowball inside the vehicle.', 'Incident reported ahead. It\'s me.'],
    miss: ['Recalculating...', 'Recalculating... recalculating...', 'Missed your turn. Making a U-turn.'],
    wall: ['Make a U-turn. MAKE A U-TURN.', 'Destination is behind a wall. Proceeding anyway.'],
    stun: ['GPS signal lost. Which way is down?', 'Recalculating... recalc... ulating...', 'You are here. Where is here?'],
    phase: ['Taking a shortcut. Through the ground.', 'Avoid tolls: OFF. Avoid you: OFF.'],
    low: ['Your vehicle is low on vehicle.', 'Low fuel. Low plow. Low chances.'],
    gloat: ['Arrived. Parking on top of you.', 'Route complete. Please rate your trip.'],
    death: ['Destination... factory... (do not question)...', 'Re... calc... u... lat...'],
  },
  slush: {
    hit: ['Tag! You\'re it. And on fire.', 'Too hot to handle? Yes. Me.', 'Sizzle!'],
    hurt: ['Ow! Hot! Wait, that\'s me.', 'Hey! I\'m molten! Be careful!', 'You\'re just jealous I\'m the hot one.'],
    wall: ['That wall was cold. Like my sibling.', 'Who keeps moving the walls?!'],
    stun: ['I\'m... seeing... steam...', 'Melting... a little... embarrassing...'],
    phase: ['...I never even liked SLEET. NOW YOU\'LL PAY.', 'Fine! I\'ll do it MYSELF. Like always!'],
    low: ['Your plow\'s running hot. Heh.'],
    gloat: ['We did it!', 'Hot streak!'],
    death: ['Tell SLEET... it was too warm in here...'],
  },
  sleet: {
    hit: ['Chill out. Permanently.', 'Ice to meet you.', 'Freeze! I mean it.'],
    hurt: ['Brr-utal.', 'That was cold. I like that. Ow.', 'Rude AND drafty.'],
    wall: ['Who put a wall in my way? SLUSH, was it you?'],
    stun: ['Numb... can\'t feel... my treads...', 'Brain... freeze...'],
    phase: ['...I never even liked SLUSH. NOW I\'M MAD.', 'Cold? You haven\'t SEEN cold.'],
    low: ['You look cold. Good.'],
    gloat: ['*I* did it.', 'Cool. Very cool.'],
    death: ['Tell SLUSH... it was too cold in here...'],
  },
  // THE DONALD runs his own taunt rotation (bosses.ts DONALD_TAUNTS); these only cover hits, misses and the end.
  donald: {
    hit: ['Tremendous hit. People are saying it\'s the best hit.', 'Look at that. Beautiful. Nobody hits like me.', 'Deported! To the floor!'],
    hurt: ['Fake hit! That was a fake hit!', 'Ow. Very unfair. Very, very unfair.', 'Who allowed this? I didn\'t allow this.'],
    low: ['Your plow is looking very low energy.', 'Sad! Very sad plow.'],
    gloat: ['Biggest wreck ever. Everybody saw it.', 'You\'re fired. From your plow.'],
    death: ['Rigged... totally rigged...'],
  },
  // MEGAPLOW Ω runs its own taunts and the slide deck; these only react to the player.
  omega: {
    hit: ['Your performance review: concerning.', 'That\'s going in the quarterly report.', 'As predicted on slide 9.'],
    hurt: ['That was not in the deck.', 'Let\'s take that offline.', 'I\'ll allow one question. Not that one.'],
    low: ['Your plow is trending downward. As forecast.', 'Have you considered not having a driver?'],
    gloat: ['Thank you. That concludes the driver portion.', 'Please collect your participation lanyard.'],
    death: ['Five more minutes... final slide... please...'],
  },
};

/** SLUSH & SLEET argue with each other: lines alternate speakers, starting with `first`, ~DIALOG_GAP s apart. */
export interface TwinDialog {
  first: 'slush' | 'sleet';
  lines: readonly string[];
}
export const DIALOG_GAP = 1.9;

export const TWIN_INTRO: readonly TwinDialog[] = [
  { first: 'slush', lines: ['I\'ll take this one.', 'I called it first.', 'You did NOT.'] },
  { first: 'sleet', lines: ['Don\'t help me.', 'I wasn\'t going to help you.', 'Good.', 'GOOD.'] },
];

export const TWIN_DIALOGS: readonly TwinDialog[] = [
  { first: 'slush', lines: ['You take them.', 'No, YOU take them.', 'I took the last one!'] },
  { first: 'sleet', lines: ['It\'s freezing in here.', 'It\'s BOILING in here.', '...Can we not do this right now?'] },
  { first: 'slush', lines: ['The thermostat always liked you better.', 'The thermostat is a dial, SLUSH.'] },
  { first: 'sleet', lines: ['Stop copying me.', 'Stop copying ME.', 'Stop copying— ugh.'] },
  { first: 'slush', lines: ['Is it hot in here or is it me?', 'It\'s you. It\'s always you.'] },
  { first: 'sleet', lines: ['The memo said don\'t collaborate.', 'Then stop helping!', 'I\'m NOT helping!'] },
  { first: 'slush', lines: ['Watch this!', 'Not watching.', 'You\'re watching.', '...A little.'] },
  { first: 'sleet', lines: ['You left the oven on.', 'I AM the oven.'] },
  { first: 'slush', lines: ['Lukewarm truce?', 'Never.', '...Room temperature truce?', 'Ask me later.'] },
];

/** A twin landed a hit / took one: the other one chimes in (said by the OTHER twin). */
export const TWIN_ASSIST: readonly string[] = ['I softened that one up for you.', 'Show-off.', 'That one was mine.', 'Assist: me.'];
export const TWIN_SNICKER: readonly string[] = ['Ha!', 'Serves you right.', 'Walk it off.', 'I\'m not laughing. (laughing)'];

/** MEGAPLOW Ω's slide deck (world space, over its head). Rotates every SLIDE_GAP s within its phase; jumps on events. */
export interface Slide {
  title: string;
  /** Bullet points (two or three short ones read best on the hologram). */
  bullets: readonly string[];
  /** A tiny chart drawn under the bullets. */
  chart?: 'down' | 'up' | 'pie' | 'flat';
}
export const SLIDE_GAP = 11;

export const OMEGA_SLIDES: Record<'p1' | 'p2' | 'p3' | 'hit' | 'hurt' | 'gloat' | 'death', readonly Slide[]> = {
  p1: [
    { title: 'SLIDE 1: WELCOME', bullets: ['Agenda: you lose', 'Q&A: no'], chart: 'flat' },
    { title: 'SLIDE 7: THE PROBLEM', bullets: ['Plows: good', 'Drivers: slow, emotional', 'Needs lunch (?!)'], chart: 'down' },
    { title: 'SLIDE 9: THE SOLUTION', bullets: ['Remove driver', 'Keep plow', 'Keep snow (all of it)'], chart: 'up' },
    { title: 'SLIDE 11: SNOW HOLDINGS', bullets: ['Ω: 100%', 'Valley: 0%', 'Very healthy'], chart: 'pie' },
  ],
  p2: [
    { title: 'SLIDE 14: WHY YOU LOSE', bullets: ['1. You', '2. See point 1'], chart: 'down' },
    { title: 'SLIDE 15: Q&A', bullets: ['(no questions)'], chart: 'flat' },
    { title: 'SLIDE 16: INTERNS', bullets: ['Unpaid', 'Expendable', 'Currently attacking you'], chart: 'up' },
    { title: 'SLIDE 19: SYNERGY', bullets: ['Synergy', 'Synergy', 'Synergy (cont.)'], chart: 'up' },
  ],
  p3: [
    { title: 'SLIDE 22: PLAN B', bullets: ['Same as Plan A', 'But angrier'], chart: 'up' },
    { title: 'SLIDE 23: Q4 OUTLOOK', bullets: ['Total victory', '(pending)'], chart: 'down' },
    { title: 'SLIDE 24: CONTINGENCY', bullets: ['Press harder', 'Blame interns'], chart: 'flat' },
    { title: 'SLIDE 26: NOTES TO SELF', bullets: ['Do NOT let them', 'reach the core'], chart: 'down' },
  ],
  hit: [
    { title: 'SLIDE 31: AS PREDICTED', bullets: ['Driver: impacted', 'Ω: smug'], chart: 'up' },
    { title: 'APPENDIX A: THAT HURT', bullets: ['(for you)'], chart: 'up' },
  ],
  hurt: [
    { title: 'SLIDE ??: DRAFT', bullets: ['Do not show', 'this slide'], chart: 'down' },
    { title: 'SLIDE 18: KNOWN ISSUES', bullets: ['Ouch', 'Ouch (again)'], chart: 'down' },
    { title: 'ERRATA', bullets: ['Slide 14 is', 'under review'], chart: 'down' },
  ],
  gloat: [{ title: 'SLIDE 40: THANK YOU', bullets: ['Driver: removed', 'Please exit left'], chart: 'up' }],
  death: [{ title: 'SLIDE 41: ERROR', bullets: ['Driver exceeded', 'projections'], chart: 'down' }],
};

/* ------------------------------------------------------------------ emotes */

/** Emote pools: emoji (one glyph each) and short WORDS (caps). The director picks one at random. */
export const EMOTES = {
  spot: ['❗', '👀', '😤', '😠', '🤖', '❗', 'HEY!', 'OI!', 'THERE!'],
  hurt: ['💢', '😠', '😣', '🤕', '😖', '💢', 'OW!', 'RUDE', 'HEY!', 'MY PAINT'],
  bigHurt: ['😵', '🤯', '💫', '😵', 'OOF'],
  stun: ['💫', '😵', '🌀', '⭐', '💫', 'BZZT', '...HUH?'],
  freeze: ['🥶', '🧊', '❄️', '🥶', 'BRRR'],
  lava: ['🔥', '🥵', '😱', '🔥', 'HOT HOT HOT', 'OUCH', 'AAAH'],
  launch: ['😱', '🙀', '🚀', 'WHEEE!', 'AAAAH', 'I CAN FLY', 'NOT AGAIN'],
  land: ['😵', '🤕', '💥', 'OOF', 'STUCK IT'],
  allyDown: ['😰', '😢', '🫡', '😨', '😭', '🙏', 'NOOO', 'DAVE!', 'RIP', 'NOT KEVIN!', 'IT OWED ME', 'GULP'],
  scared: ['😱', '😨', '🏃', '🙀', '🫣', '😱', 'NOPE', 'RUN!', 'NOT TODAY', 'BIG BALL!', 'MOMMY'],
  gloat: ['😂', '🎉', '🕺', '💃', '👏', '😎', '🥳', '🤣', 'GG', 'EZ', 'LOL', 'WE WON?'],
  playerLow: ['😈', '😏', '🤑', '😈', 'GET \'EM'],
  lastBot: ['😳', '😬', '🥲', '😅', 'UH OH', '...HI', 'JUST ME?', 'WHERE IS EVERYONE'],
  steal: ['😎', '💰', '🤑', '😏', 'YOINK', 'MINE', 'THANKS!', 'FINDERS KEEPERS'],
  block: ['😏', '🛡️', '🙅', 'NOPE', 'BLOCKED', 'NICE TRY'],
  aim: ['🎯', '🧐', '🎯', 'HOLD STILL'],
  revive: ['😇', '✨', 'I\'M BACK', 'MISS ME?'],
  split: ['🐣', '👶', '😄', '🐣', 'WE\'RE FREE', 'TINY!'],
  arrive: ['👋', '😤', '🤖', 'HELLO', 'WORK WORK', 'CLOCKING IN', 'REPORTING'],
  boss: ['🙇', '👀', '😬', '🫡', 'BOSS!', 'LOOK BUSY'],
  combo: ['😱', '😨', '😳', '🫨', 'WHAT', 'HOW'],
  idle: ['💤', '🤔', '🎵', '🙄', '🥱', '📱', 'ON BREAK', '...'],
  rally: ['📣', '🧢', '🎉', '👏', 'WOO!', 'RALLY!', 'NICE HAT', 'BIGGEST CROWD'],
  wreck: ['💀', '👻', '😵', '🪦', 'BLEH', 'WORTH IT', 'MOMMY?', 'TELL MY TOASTER', 'BYE'],
  hat: ['🧢', 'MY HAT!'],
  // bosses
  bossWind: ['😤', '😠', '😈', '😤'],
  bossStun: ['😵', '💫', '🥴'],
  bossRage: ['🤬', '😡', '💢'],
  bossLow: ['😰', '😓', '🥲'],
} as const satisfies Record<string, readonly string[]>;

export type EmoteKind = keyof typeof EMOTES;

/* ------------------------------------------------------------------ the wreck screen */

/** "CAUSE OF DEATH" on the results screen, by what landed the last hit ({name} = its display name). */
export const DEATH_LINES: Partial<Record<EnemyType | 'lava' | 'any', readonly string[]>> = {
  scrapper: ['Scrapped by a Scrapper Bot. It was handing out leaflets at the time.', 'A Scrapper Bot got you. It has 30 HP and a pamphlet.'],
  brute: ['Flattened by a Brute Dozer. It didn\'t even look up.', 'A Brute Dozer drove through you like you were a suggestion.'],
  spinner: ['Buzzsawed. The Buzzsaw Bot was just spinning there. You drove into it.', 'Diced by a Buzzsaw Bot. Julienne, to be precise.'],
  thief: ['Mugged by a Snow Thief. It took your snow and your dignity.', 'A Snow Thief got the last hit. It also got your wallet.'],
  gunner: ['Sniped by a Flurry Gunner. 26 HP. Four wheels. One job.', 'A Flurry Gunner hit you. It fires slower than you drive. Sideways was right there.'],
  bulwark: ['Shield-bashed by a Bulwark. It\'s a wall with opinions.', 'A Bulwark got you. Its back was wide open, for the record.'],
  slushpile: ['Belly-flopped by a Slushpile. You\'ll be finding slush for weeks.', 'A Slushpile sat on you. That\'s it. That\'s the whole attack.'],
  slushling: ['Scrapped by a Slushling. It had 12 HP.', 'Taken out by a Slushling. It was the size of a footstool.'],
  rallybot: ['Run over by a Rally Bot. It was wearing a very nice hat.', 'A Rally Bot got you. It was the same forty bots walking in a circle.'],
  mirror: ['Beaten by a Mirror Plow. So, technically, by yourself.'],
  magnet: ['Pulled apart by a Magnet Tower. An attractive way to go.'],
  twinlink: ['Clotheslined by the Tether Twins. Look up. Then down. Then up.'],
  rival: ['Wrecked by a rival. It will be insufferable in chat.'],
  frostbyte: ['FROSTBYTE got you. It will now play an ad over your wreck.', 'FROSTBYTE wrecked you. This wreck was brought to you by Project WHITEOUT.'],
  bulldoza: ['BULLDOZA scrapped you. You are now covered by its lifetime warranty.', 'BULLDOZA got you. It wants you off its scrap. You are now scrap.'],
  grinder: ['THE GRINDER drilled you. Its GPS says you were "on the route".', 'THE GRINDER got you. It can\'t see. It still got you.'],
  slush: ['SLUSH melted you. SLEET says it softened you up first.'],
  sleet: ['SLEET froze you solid. SLUSH is claiming the assist.'],
  donald: ['THE DONALD wrecked you. It\'s calling it the biggest wreck in history.', 'THE DONALD got you. It has already ordered a statue of the moment.'],
  omega: ['MEGAPLOW Ω removed you. You were the weakest part of the plow, per slide 14.', 'MEGAPLOW Ω wrecked you. It\'s already added a slide about it.'],
  chairman: ['THE CHAIRMAN let you go. Effective immediately.', 'THE CHAIRMAN wrecked you. Your exit interview is on Tuesday.'],
  whiteout: ['Buried by THE WHITEOUT. The valley\'s snow says hi.'],
  stormheart: ['Zapped by a Storm Heart. It wasn\'t even moving.'],
  lava: ['You drove into lava. It does not do returns.', 'Lava. The quarry warned you. Dispatch warned you. The lava itself glowed.'],
  any: ['Cause of death: plowing. Mostly the bad kind.', 'Wrecked by {name}. It\'ll be telling everyone.'],
};

/** The insurance line under the cause of death (random). */
export const CLAIMS: readonly string[] = [
  'Insurance claim: DENIED. Reason: "act of bot".',
  'Insurance claim: PENDING. Estimated wait: six to eight snowfalls.',
  'Insurance claim: APPROVED. Payout: one (1) sticker.',
  'Insurance claim: DENIED. You were the one plowing.',
  'Insurance claim: DENIED. Plow was "mostly fine" (it is on fire).',
  'Insurance claim: escalated to a manager. The manager is a bot.',
  'Insurance claim: APPROVED. Your plow has been replaced with the same plow.',
];

/** Road Crew tips (results screen after a wreck, pause menu). Mostly true. */
export const TIPS: readonly string[] = [
  'Bots can\'t hit you if you\'re not there. Dash.',
  'Your snowball is a shield. Point it at the scary thing.',
  'Lava is hot. This has been a Road Crew safety minute.',
  'Wreck a Slushpile with area damage, or enjoy three tiny new problems.',
  'Bulwarks block from the front. Their backs are very trusting.',
  'A bigger ball hits harder. The small bots also find it terrifying.',
  'Never accept a free hat at a rally.',
  'Drive sideways and Flurry Gunners miss. They are very slow learners.',
  'FROSTBYTE\'s ads can\'t be skipped. FROSTBYTE can.',
  'If the twins are arguing, let them. It\'s free damage time.',
  'Honking does nothing. Honk anyway.',
  'Slide 14 is wrong. You are the best part of the plow.',
  'Garage upgrades never max out. Neither does the coffee budget.',
  'Bosses that charge into walls get stunned. Stand in front of a wall. Move.',
  'A dash through a bot is a Dash Strike. A dash into a wall is a learning experience.',
  'THE GRINDER can\'t see. Its GPS can\'t either.',
  'Coins are kept when you\'re wrecked. Dignity is not, but coins are.',
  'Whirlwind pulls bots in. Then it lets them go. Very fast.',
  'If a Snow Thief steals your snow, it\'s fast. Be faster. Or angrier.',
];

/** A Scrapper "hands out a leaflet" (slaps it onto your windscreen). */
export const LEAFLETS: readonly { head: string; body: string; small: string }[] = [
  { head: 'PROJECT WHITEOUT', body: 'The future has no drivers.', small: 'You are a driver. Just saying.' },
  { head: 'TIRED OF DRIVING?', body: 'Let Ω drive. Forever.', small: 'Terms and conditions: all of them.' },
  { head: 'NOW HIRING', body: 'Drivers wanted. For an exciting opportunity.', small: 'Break room. Surveys. Coffee (bad).' },
  { head: 'SNOW: OVERRATED', body: 'Ask yourself: why plow?', small: 'Paid for by Ω. Ω pays for everything.' },
  { head: 'FREE HAT!', body: 'Join the rally! Never come back down!', small: 'Hats are very nice.' },
  { head: 'YOU\'VE BEEN SELECTED', body: 'Congratulations! Your seat is now optional.', small: 'Please do not resist the opportunity.' },
];

/** Gear flavor text (Garage gear cards, under the stats). Dry, never a stat. */
export const GEAR_QUIPS: Record<string, string> = {
  steelWedge: 'A wedge. Of steel. Marketing had the day off.',
  spikedShare: 'Technically a farming tool. Technically.',
  frostEdge: 'Cold enough to make a bot reconsider its life choices.',
  avalancheBlade: 'Not recommended near mountains. Or people. Or mountains with people.',
  rivetedFrame: 'Four hundred rivets. We counted. Twice. Got different numbers.',
  scrapRecycler: 'One bot\'s scrap is another plow\'s breakfast.',
  glacierShell: 'Ice armour. Do not park it in the sun.',
  phoenixPlating: 'Rises from the ashes. The ashes are usually you.',
  nitroTank: 'Warning label removed for aerodynamics.',
  turbineFan: 'Also cools your coffee. Accidentally.',
  jetTurbine: 'The Road Crew did not approve this. The Road Crew installed it anyway.',
  packCompactor: 'Snow goes in. Denser snow comes out. Nobody asks questions.',
  overclockChip: 'Voids the warranty. You didn\'t have one.',
  luckyMagnet: 'Attracts coins, scrap, and one (1) confused Snow Thief.',
  snowGlobe: 'Shake well. Do not shake while driving. Do it anyway.',
  repairDrone: 'Fixes your plow. Judges your driving.',
};
