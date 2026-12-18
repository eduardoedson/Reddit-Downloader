import { initRedditModule } from '../modules/reddit/content';

const host = window.location.hostname;

// reddit.com, www., old., new., sh. and np. subdomains.
if (host === 'reddit.com' || host.endsWith('.reddit.com')) {
  initRedditModule();
}
