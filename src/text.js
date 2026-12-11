// Teks per platform. Postingan lama (tanpa post.texts) tetap memakai title/caption bersama.
function join(...parts) {
  return parts.map((p) => (p || '').trim()).filter(Boolean).join('\n\n');
}

function texts(post) {
  const t = post.texts || {};
  const shared = post.caption || '';
  return {
    youtubeTitle: (t.youtube?.title || post.title || post.originalName || 'Video baru').trim(),
    youtubeDescription: t.youtube?.description ?? shared,
    instagram: t.instagram?.caption || shared,
    tiktok: t.tiktok?.caption || shared,
  };
}

module.exports = {
  youtube(post) {
    const t = texts(post);
    return { title: t.youtubeTitle, description: join(t.youtubeDescription, post.hashtags) };
  },
  instagram: (post) => join(texts(post).instagram, post.hashtags).slice(0, 2200),
  tiktok: (post) => join(texts(post).tiktok, post.hashtags).slice(0, 2200),
};
