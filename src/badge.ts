const site = 'https://advent-of-slop.quesma.com';

const css = `
  nav {
    position: fixed;
    top: 0;
    right: 0;
    z-index: 2147483647;
    display: flex;
    max-width: 100vw;
    white-space: nowrap;
    background: #0f3b2d;
    border-bottom: 2px solid #e2ab2f;
    cursor: inherit;
    font: 400 8px/1.4 'Press Start 2P', monospace;
  }
  a,
  button {
    flex: none;
    cursor: inherit;
  }
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid #e2ab2f;
    outline-offset: 2px;
  }
  a {
    padding: 6px 8px;
    color: #f6ecd6;
    text-decoration: none;
  }
  a:hover {
    color: #e2ab2f;
  }
  .site {
    font-weight: 400;
  }
  .day {
    background: #b8232f;
  }
  /* Always one row: where the window is too narrow for it, the name is cut short. */
  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    color: #e2ab2f;
    text-overflow: ellipsis;
  }
  button {
    border: 0;
    padding: 6px 8px;
    background: none;
    color: #e2ab2f;
    font: inherit;
    text-align: left;
    cursor: inherit;
  }
  button:hover {
    color: #f6ecd6;
  }
  .share:hover {
    background: #f6ecd6;
    color: #1c1a17;
  }
  .share {
    background: #e2ab2f;
    color: #1c1a17;
  }
  .menu {
    position: absolute;
    top: 100%;
    right: 0;
    display: flex;
    flex-direction: column;
    background: #0f3b2d;
    border: 2px solid #e2ab2f;
  }
  .menu[hidden] {
    display: none;
  }
  .menu a,
  .menu button {
    display: flex;
    align-items: center;
    gap: 0.5em;
    padding: 7px 9px;
  }
  .network-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.4em;
    height: 1.4em;
    background: #e2ab2f;
    color: #0f3b2d;
    font-size: 6px;
    line-height: 1;
  }
  @media (max-width: 600px) {
    nav {
      overflow: hidden;
      font-size: 6px;
    }
    a,
    button {
      padding: 5px 6px;
    }
    .site,
    .name {
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
`;

// Where the page can be shared.
type Network = { name: string; href: (address: string, title: string) => string };

const query = (base: string, values: Record<string, string>): string => `${base}?${new URLSearchParams(values)}`;

const networks: Network[] = [
  {
    name: 'X',
    href: (url, text) => query('https://x.com/intent/post', { text, url }),
  },
  {
    name: 'LinkedIn',
    href: (url) => query('https://www.linkedin.com/sharing/share-offsite/', { url }),
  },
  {
    name: 'Bluesky',
    href: (url, text) => query('https://bsky.app/intent/compose', { text: `${text} ${url}` }),
  },
  {
    name: 'Facebook',
    href: (u) => query('https://www.facebook.com/sharer/sharer.php', { u }),
  },
];

const mark = (name: string): HTMLElement => {
  const made = document.createElement('span');
  made.className = 'network-mark';
  made.textContent = name === 'LinkedIn' ? 'in' : name === 'Bluesky' ? 'B' : name === 'Facebook' ? 'f' : 'X';
  made.setAttribute('aria-hidden', 'true');
  return made;
};

const button = (text: string): HTMLButtonElement => {
  const made = document.createElement('button');
  made.type = 'button';
  made.textContent = text;
  return made;
};

// "Share", at the right end of the label: a click opens a list of the networks and "Copy link" under it. What is
// shared is this page, under its own title.
const share = (host: HTMLElement): [HTMLButtonElement, HTMLElement] => {
  const opener = button('Share');
  opener.className = 'share';
  opener.setAttribute('aria-expanded', 'false');
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.hidden = true;

  const links = networks.map(({ name, href }) => {
    const anchor = document.createElement('a');
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    anchor.append(mark(name), name);
    return { anchor, href };
  });
  const copy = button('Copy link');
  menu.append(...links.map(({ anchor }) => anchor), copy);

  const address = (): string => location.origin + location.pathname;
  let shown = false;
  const open = (next: boolean): void => {
    shown = next;
    menu.hidden = !shown;
    opener.setAttribute('aria-expanded', String(shown));
    copy.textContent = 'Copy link';
    // The page may have set its title since it loaded.
    if (shown) for (const { anchor, href } of links) anchor.href = href(address(), document.title);
  };

  opener.addEventListener('click', () => open(!shown));
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(address());
    copy.textContent = 'Link copied';
  });
  document.addEventListener('click', (event) => {
    if (!event.composedPath().includes(host)) open(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') open(false);
  });
  return [opener, menu];
};

const link = (part: 'site' | 'day' | 'name', href: string, text: string): HTMLAnchorElement => {
  const anchor = document.createElement('a');
  anchor.className = part;
  anchor.href = href;
  anchor.textContent = text;
  return anchor;
};

class AdventBadge extends HTMLElement {
  connectedCallback(): void {
    const day = Number(this.getAttribute('day'));
    if (!Number.isInteger(day) || day < 1 || day > 24) {
      throw new Error(`<advent-badge> needs day="1" to day="24", got ${this.getAttribute('day')}`);
    }
    const name = this.getAttribute('name');
    if (name === null || name.trim() === '') {
      throw new Error('<advent-badge> needs name="...", the title of its day, such as name="Living fishtank"');
    }
    const style = document.createElement('style');
    style.textContent = css;
    const label = document.createElement('nav');
    const door = link('day', `${site}/day/${day}/`, String(day));
    door.setAttribute('aria-label', `Day ${day}`);
    label.append(
      link('site', `${site}/`, 'Advent of AI Slop'),
      door,
      link('name', `${site}/day/${day}/`, name),
      ...share(this),
    );
    this.attachShadow({ mode: 'open' }).append(style, label);
  }
}

customElements.define('advent-badge', AdventBadge);
