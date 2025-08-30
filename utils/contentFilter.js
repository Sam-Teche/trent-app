const Filter = require("bad-words");
const filter = new Filter();

// Add custom words to filter
filter.addWords("customBadWord1", "customBadWord2");

const moderateContent = (text) => {
  if (!text) return { isClean: true, cleanText: text };

  const isClean = !filter.isProfane(text);
  const cleanText = filter.clean(text);

  return { isClean, cleanText };
};

const extractHashtags = (text) => {
  if (!text) return [];
  const hashtags = text.match(/#[a-zA-Z0-9_]+/g);
  return hashtags ? hashtags.map((tag) => tag.toLowerCase()) : [];
};

const extractMentions = (text) => {
  if (!text) return [];
  const mentions = text.match(/@[a-zA-Z0-9_]+/g);
  return mentions
    ? mentions.map((mention) => mention.substring(1).toLowerCase())
    : [];
};

module.exports = { moderateContent, extractHashtags, extractMentions };
