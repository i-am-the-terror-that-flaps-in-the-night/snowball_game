/* Snowdome Brawl fake lobby chat (brawl/BrawlChat.ts picks who says what; ui/BrawlHud.ts draws it).
 * Purely cosmetic: the rivals trash-talk like an online lobby. Same tone as config/lore.ts: deadpan and a bit
 * absurd, written for teens and adults. Friendly ribbing only: no slurs, no profanity, no real people, and never
 * properly mean to the player.
 *
 * Placeholders: {killer}, {victim}, {name} (the streaker, or a random fighter in idle / system lines), {streak}
 * (a number) and {player} (how the lobby refers to the player: CHAT_PLAYER_ALIAS). Where the player IS the killer,
 * victim or streaker, those placeholders read as the alias too. */

/** What the rivals call the player (the player's tag colour, PLAYER_BRAWL_COLOR, is orange). */
export const CHAT_PLAYER_ALIAS = 'orange';

export const BRAWL_CHAT = {
  /** Match start (during the countdown). */
  greet: [
    'gl hf',
    'glhf everyone',
    'who invited the plow with the clown horn',
    'first time on this map, go easy',
    'hi mom',
    'is this ranked',
    'my plow smells like new car and fear',
    'do NOT hit me im just here for the cocoa',
    'lag warning, my router is in the garage',
    'plowing for my nan today. shes watching.',
    'hf, and by hf i mean ill be hitting you',
    'alright whos camping the cocoa this time',
    'wait which button is dash',
    'reminder that snow is temporary but K/D is forever',
  ],
  /** A rival just got wrecked by another rival: the victim's excuse. */
  victim: [
    'ez.',
    'ez (for you)',
    'lag',
    'LAG',
    'my controller died',
    'that was my cousin playing',
    'reported',
    'i was AFK',
    'my cat stepped on dash',
    'ok that one actually was lag tho',
    'the sun was in my eyes. we are indoors.',
    '{killer} is using a steering wheel, 100%',
    'how. HOW.',
    'i let you have that one {killer}',
    'my snowball was buffering',
    'that hitbox should be illegal',
  ],
  /** A rival just wrecked another rival: the killer gloats. */
  killer: [
    'ez',
    'sit',
    'get plowed',
    'snow way',
    'sit down {victim}',
    '{victim} pls',
    'clip that',
    'that one is going in the montage',
    'imagine getting plowed in a dome',
    'thanks for the snowball {victim}',
    '{victim} you good?',
    'not even my main plow',
    'thats what the blade is for',
    'brrr',
    'free real estate',
  ],
  /** A rival hit a wall on its own (no killer). */
  selfWreck: [
    'who put a wall there',
    'the wall was lagging',
    'that wall is cracked',
    'i meant to do that',
    'dont clip that',
    'my steering is set to vibes',
  ],
  /** The PLAYER wrecked this rival: the victim reacts to the player. */
  byPlayer: [
    'ok who IS that',
    'nerf {player} plow',
    'is that a bot? it plays like a bot.',
    '{player}, what did i ever do to you',
    'excuse me, i was eating cocoa',
    '{player} has paddles on their controller, calling it',
    'who let a sweat in this lobby',
    'spectating {player} to learn. ok im lost.',
    'how is {player} so fast, is it the jingle',
    'i was literally about to win',
    'respectfully {player}, stop',
    'i will remember this {player}',
  ],
  /** Someone else chimes in after the player's kill. */
  byPlayerReply: [
    'lol',
    '{player} is farming us',
    '{victim} got {player}\'d',
    'someone team on {player}',
    '{player} plays like they read the manual',
    'F',
  ],
  /** A rival wrecked the PLAYER: friendly gloating. */
  wreckedPlayer: [
    'gg go next',
    'should\'ve dashed',
    'nothing personal {player}, its a plow thing',
    '{player} down!',
    'get plowed {player} (respectfully)',
    'ez (that was not ez)',
    'youll get me next time. you wont.',
    'whirlwind diff',
    'orange you glad i didnt use my ultimate',
    'respawn and try again, ill wait here',
    'nice try {player}, honestly',
    'see you in 3 seconds',
    'that was for earlier',
  ],
  /** Bystanders after the player goes down. */
  playerDown: [
    'F',
    'o7',
    'rip {player}',
    'finally',
    '{killer} with the big play',
    '{player} has fallen, the dome is free',
  ],
  /** The player wrecked themselves (wall, no killer). */
  playerSelfWreck: [
    'did {player} just lose to a wall',
    'wall 1, {player} 0',
    '{player} plowed themselves, respect',
    'the wall is the real final boss',
    'we all saw that {player}',
  ],
  /** Someone reached a streak tier: the others react. */
  streak: [
    'someone stop {name}',
    '{name} is cracked',
    '{name} pls',
    '{name} has {streak}, everyone team up',
    'how does {name} have {streak} already',
    '{name} is not real',
    'report {name} for being good',
    '{name} is playing a different difficulty',
    'nobody fight {name}, it only encourages them',
    '{name} has a {streak} streak and a dream',
    'is {name} drinking the cocoa straight from the pot',
    'everyone hit {name}. not me. im busy.',
  ],
  /** The streaking rival brags back. */
  streakBrag: [
    '{streak} and counting',
    'im just warming up',
    'dont mind me',
    'this is my practice plow',
    'someone come stop me. please. im scared.',
    'whos next',
  ],
  /** Someone ended a streak (third party reacts). */
  shutdown: [
    '{killer} ended {victim}\'s streak, clip it',
    'SHUTDOWN. {victim} in shambles',
    '{killer} with the bounty, respect',
    '{victim}\'s streak: gone. reduced to slush.',
    '{killer} said no',
    'rip {victim}\'s {streak} streak',
    'a moment of silence for {victim}\'s {streak} streak',
    'the {streak} streak has left the dome',
  ],
  /** Nothing has happened for a while. */
  idle: [
    'anyone else\'s snow taste like pennies',
    'brb mom says dinner',
    'does anyone know how to turn off the jingle',
    'why is the arena a dome',
    'is THE DONALD announcing again',
    'is the cocoa free or do i pay at the end',
    'who keeps honking',
    'real question: where does the snow go',
    'my plow just made a noise it has never made before',
    'does anyone else hear the dome humming',
    'how do i change my horn',
    'lowkey this dome is cozy',
    'my little brother wants a turn after this',
    'ping 400 but vibes 1000',
    'why does my plow have a cupholder if i cant drink',
    '{name} nice paint, where did you get it',
    '{name} hows your day going btw',
  ],
  /** Grey system-message gags (no speaker). */
  system: [
    '{name} has changed their name to {name}2',
    '{name} is now AFK (just kidding)',
    '{name}\'s plow has been reported for being too shiny',
    '[SERVER] Reminder: be nice. The snow can hear you.',
    '[SERVER] The dome is not a hat. Please stop asking.',
    '{name} is typing...',
    '[SERVER] Cocoa is complimentary. Cocoa is always complimentary.',
    '{name} earned the achievement: Touched Snow',
    '[SERVER] This match is recorded for quality and snow purposes.',
    '{name} tried to mute the jingle. It did not work.',
    '[SERVER] Please do not lick the dome.',
  ],
  /** 30 seconds left. */
  last30: [
    'last 30 secs!!',
    '30 seconds, everyone go crazy',
    'LAST 30',
    'quick someone give me a kill',
    '30s left and i have a plan (i dont)',
  ],
  /** The last few seconds. */
  end: [
    'gg everyone',
    'gg',
    'rematch?',
    'gg wp',
    'ggs, same lobby again?',
    'gg, im telling everyone i won',
    'gg, my hands are cold for some reason',
    'gg {player}',
  ],
} as const satisfies Record<string, readonly string[]>;

export type ChatPool = keyof typeof BRAWL_CHAT;
