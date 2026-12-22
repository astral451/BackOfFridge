// The password rules, in one place. Used when someone signs up, changes their
// password, or logs in (to spot an old password that wouldn't pass today).
//
// Deliberately NOT required: special characters, digits, or capitals. Those
// rules push people to "Password1!"-style passwords that are easy to guess.
// Length matters most, so a few random words with spaces is a good password.
// Anything is allowed: letters, digits, spaces, dashes, underscores, symbols,
// accented letters, emoji.
//
// The 72-byte cap is bcrypt's own limit: it silently ignores anything past
// 72 bytes, so a longer password would give a false sense of strength.

const MIN_LENGTH = 10;
const MAX_BYTES = 72;

const HINT =
  `At least ${MIN_LENGTH} characters, up to ${MAX_BYTES}. Letters, numbers, spaces, dashes, underscores and ` +
  'symbols are all fine, and none of them are required. Length is what counts: a few random words with ' +
  'spaces ("green kettle sings loudly") is a strong password. Avoid common passwords and your username.';

// Common passwords, as bare letters (digits and symbols stripped). A password
// is refused if, stripped the same way, it equals one of these: "Password1!",
// "p@ssw0rd123" and "PASSWORD" all collapse to "password".
const COMMON = new Set((
  'password passwort passw0rd letmein welcome iloveyou lovelove admin administrator login master ' +
  'qwerty qwertyuiop qwertyuio asdfghjkl asdfgh zxcvbnm azerty monkey dragon football baseball soccer ' +
  'hockey basketball sunshine princess shadow superman batman spiderman trustno freedom whatever ' +
  'michael jennifer jordan hunter ranger buster thomas tigger charlie andrew matthew daniel jessica ' +
  'ashley bailey fridge backoffridge groceries pantry kitchen freezer family household changeme secret ' +
  'computer internet starwars pokemon hello helloworld hellohello test testing tester guest default ' +
  'summer winter spring autumn fall january february march april may june july august september ' +
  'october november december monday tuesday wednesday thursday friday saturday sunday cheese chocolate ' +
  'cookie coffee pepper ginger banana mustang corvette cheyenne snoopy blink starwars access abcdefghij ' +
  'abcdefgh letmein1 trustno1 mypassword mypass passpass passwordpassword newpassword oldpassword ' +
  'yourpassword thepassword username userpass rootroot toor iloveu loveyou foreverlove'
).split(/\s+/).filter(Boolean));

const LEET = { '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i' };

function lettersOnly(s) {
  return s.replace(/[^a-z]/g, '');
}

function leetLetters(s) {
  // Trailing digits and symbols ("p@ssw0rd!!", "...123") are dropped first so
  // they aren't mistaken for look-alike letters.
  return lettersOnly(s.replace(/[^a-z]+$/, '').replace(/[0134578@$!]/g, (c) => LEET[c]));
}

const SEQUENCES = [
  'abcdefghijklmnopqrstuvwxyz',
  '01234567890123456789',
  'qwertyuiopasdfghjklzxcvbnm',
  'qwertyuiop', 'asdfghjkl', 'zxcvbnm',
];

function isSequence(s) {
  const t = s.replace(/[\s_-]/g, '');
  if (t.length < MIN_LENGTH) return false;
  const rev = [...t].reverse().join('');
  return SEQUENCES.some((seq) => seq.includes(t) || seq.includes(rev));
}

// Returns null if the password is acceptable, else a plain-English reason.
// username is optional: a password containing it is refused.
function checkPassword(password, { username } = {}) {
  if (typeof password !== 'string' || password.length === 0) return 'Password is required.';
  if ([...password].length < MIN_LENGTH) {
    return `Password must be at least ${MIN_LENGTH} characters. Spaces, dashes and underscores count, so a few words strung together works well.`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_BYTES) {
    return `Password can be at most ${MAX_BYTES} characters (accented letters and emoji count as more than one).`;
  }
  if (password !== password.trim()) return 'Password can\'t start or end with a space.';
  if (new Set([...password]).size < 5) return 'Password needs more variety than that.';
  if (/^\d+$/.test(password)) return 'Password can\'t be only numbers. Add some letters or words.';

  const lower = password.toLowerCase();
  const name = (username || '').trim().toLowerCase();
  if (name.length >= 3 && lower.includes(name)) return 'Password can\'t contain your username.';

  if (isSequence(lower)) return 'That is a keyboard or alphabet sequence, which is one of the first things guessed.';
  if (COMMON.has(lettersOnly(lower)) || COMMON.has(leetLetters(lower))) {
    return 'That password is too common. Try a few unrelated words instead.';
  }
  return null;
}

module.exports = { MIN_LENGTH, MAX_BYTES, HINT, checkPassword };
