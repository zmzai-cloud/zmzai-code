// Read-only upstream snapshot. Keep GitHub's two independent rankings intact.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const repo = 'deepseek-ai/deepseek-harness';
const watch = [5505, 12708, 9703, 12758, 16179, 6022, 773];
const ranking = sort => `search(type: DISCUSSION, query: "repo:${repo} sort:${sort}", first: 20) {
  discussionCount nodes { ...Post }
}`;
const query = `fragment Post on Discussion {
  number title url closed upvoteCount reactions(content: THUMBS_UP) { totalCount }
}
query {
  repository(owner: "deepseek-ai", name: "deepseek-harness") {
    hasIssuesEnabled hasDiscussionsEnabled
    releases(first: 5, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes { tagName isPrerelease publishedAt url }
    }
    ${watch.map(n => `post${n}: discussion(number: ${n}) { ...Post }`).join('\n')}
  }
  likes: ${ranking('reactions-+1-desc')}
  votes: ${ranking('top')}
}`;

export function summarize({ repository, likes, votes }, tags, pinned) {
  const posts = nodes => nodes.filter(Boolean).map(post => ({
    number: post.number, title: post.title, thumbsUp: post.reactions.totalCount,
    upvotes: post.upvoteCount, closed: post.closed, url: post.url,
  }));
  return {
    pinned, latest: tags.latest, next: tags.next,
    releases: repository.releases.nodes.filter(r => r.publishedAt),
    issuesEnabled: repository.hasIssuesEnabled, discussionsEnabled: repository.hasDiscussionsEnabled,
    discussionCount: likes.discussionCount,
    byThumbsUp: posts(likes.nodes), byUpvotes: posts(votes.nodes),
    watched: posts(watch.map(n => repository['post' + n])),
  };
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const tags = JSON.parse(execFileSync('npm', ['view', '@deepseek-ai/dsh', 'dist-tags', '--json',
    '--registry=https://registry.npmjs.org', '--prefer-online'], { timeout: 30_000 }));
  const { data } = JSON.parse(execFileSync('gh', ['api', 'graphql', '--hostname', 'github.com',
    '-f', 'query=' + query], { timeout: 30_000 }));
  const snapshot = summarize(data, tags, pkg.dependencies['@deepseek-ai/dsh']);
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), ...snapshot }, null, 2));
}
