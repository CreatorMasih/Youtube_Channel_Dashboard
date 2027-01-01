const path = require('path');

const TITLE_HOOKS = [
  'Raat 3 Baje Darwaze Pe Kaun Tha? 😱',
  'Never Watch This Alone at 3AM... 💀',
  'Aakhri Recording Jo Sabne Chhupa Di... 👁️',
  'Wait Until You Hear the Whisper... 🕯️',
  'Us Kamre Mein Koi Akela Nahi Tha... 😨',
  'Don\'t Look Behind You After Watching This',
  'Andhere Mein Kuch Khada Tha... 👀',
  'Only 1% Notice What\'s in the Background...',
  'Darwaza Andar Se Band Tha... Par Kaun Aaya? 🚪',
  'Turn Off the Lights If You Dare... 🖤',
  'Is Ghar Se Aaj Bhi Aawazein Aati Hain...',
  'What They Found on This Camera Is Terrifying'
];

const DESCRIPTION_INTROS = [
  'Would you survive this nightmare? Watch till the very end...',
  'A spine-chilling short horror story best watched with headphones on.',
  'Some doors should never be opened after midnight. Did you spot the twist?',
  'True-feeling horror in under 60 seconds. Subscribe for 2 daily scary stories!',
  'Listen closely... not everything in the shadows is just your imagination.'
];

const BASE_HASHTAGS = ['#horror', '#scarystories', '#shorts'];
const EXTRA_HASHTAGS = [
  '#horrorshorts',
  '#creepy',
  '#scary',
  '#paranormal',
  '#ghoststory',
  '#creepypasta',
  '#nightmare',
  '#haunted',
  '#thriller',
  '#3am'
];

function hashString(input) {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function extractPartInfo(filename) {
  const base = path.basename(filename, path.extname(filename));
  const match = base.match(/(?:\b|_|-)(?:part|pt|ep|episode|p)[\s._-]*(\d+)\b/i);
  if (!match) return { partNumber: null, cleanedBase: base };
  const partNumber = parseInt(match[1], 10);
  const cleanedBase = base.replace(match[0], ' ').trim();
  return { partNumber, cleanedBase };
}

function cleanFilenameToTopic(filename) {
  const { cleanedBase } = extractPartInfo(filename);
  const cleaned = cleanedBase
    // Strip known bundle/seller junk names
    .replace(/worklinc\.in/gi, '')
    .replace(/3d\s*animated\s*horror\s*stories/gi, '')
    .replace(/reels?\s*bundle/gi, '')
    .replace(/\bfull\b/gi, '')
    .replace(/\(\s*\d*\s*\)/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/^\d+\s+/, '')
    .replace(/\b(final|edit|v\d+|copy|raw|short|shorts|mp4|1080p|4k)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 4 || /^\d+$/.test(cleaned)) {
    return null;
  }

  return cleaned
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function generateHorrorMetadata(filename, fileId = '', opts = {}) {
  const seed = hashString(`${fileId}:${filename}`);
  const extracted = extractPartInfo(filename);
  // Only treat explicit opts.partNumber or real story part numbers as Part badge (not bundle folder "Part 1")
  const isBundleJunk = /worklinc|reels\s*bundle|3d\s*animated/i.test(filename || '');
  const partNumber = opts.partNumber || (isBundleJunk ? null : extracted.partNumber);
  const totalParts = opts.totalParts || null;

  const topic = cleanFilenameToTopic(filename);
  const hook = TITLE_HOOKS[seed % TITLE_HOOKS.length];
  const intro = DESCRIPTION_INTROS[(seed >> 2) % DESCRIPTION_INTROS.length];
  const partBadge = partNumber
    ? totalParts
      ? ` (Part ${partNumber}/${totalParts})`
      : ` (Part ${partNumber})`
    : '';

  let title;
  if (topic) {
    title = `${topic}${partBadge} | ${hook} #horror #shorts`;
  } else if (partNumber) {
    title = `Part ${partNumber}${totalParts ? `/${totalParts}` : ''} | ${hook} #horror #shorts`;
  } else {
    title = `${hook} #horror #scarystories #shorts`;
  }

  // YouTube title limit is 100 chars
  if (title.length > 98) {
    title = topic
      ? `${topic.slice(0, 52).trim()}${partBadge}... #horror #shorts`
      : `${partNumber ? `Part ${partNumber} | ` : ''}${hook.slice(0, 62).trim()} #horror #shorts`;
  }

  // Pick 3 deterministic extra hashtags
  const pickedExtras = [];
  for (let i = 0; i < 3; i++) {
    const tag = EXTRA_HASHTAGS[(seed + i * 3) % EXTRA_HASHTAGS.length];
    if (!pickedExtras.includes(tag)) pickedExtras.push(tag);
  }
  const allHashtags = [...BASE_HASHTAGS, ...pickedExtras];

  const partLine = partNumber
    ? totalParts && partNumber >= totalParts
      ? `Final Part (${partNumber}/${totalParts}) of this horror story — Subscribe for more nightly scary stories!`
      : `Part ${partNumber}${totalParts ? `/${totalParts}` : ''} of this horror story — Subscribe for Part ${partNumber + 1}!`
    : 'New horror short every night at 8:00 PM & 10:00 PM IST.';

  const description = [
    intro,
    '',
    topic ? `Story: ${topic}${partBadge}` : partLine,
    partNumber ? partLine : 'Like & Subscribe if you love late-night scary stories — comment what you noticed!',
    '',
    allHashtags.join(' ')
  ].join('\n');

  const tags = allHashtags.map((t) => t.replace(/^#/, ''));
  tags.push('youtube shorts', 'horror story', 'scary video', 'true scary stories');

  return {
    title,
    description,
    tags: [...new Set(tags)],
    hashtags: allHashtags
  };
}

module.exports = {
  generateHorrorMetadata,
  cleanFilenameToTopic
};
