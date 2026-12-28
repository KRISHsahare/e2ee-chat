import { useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { type Notice, type Settings, groupIdOf } from '../client/key-store.ts';
import { APP_NAME } from './Brand.tsx';
import { Icon } from './Icon.tsx';
import { SECURITY_LINK, peerLink } from './hooks.ts';
import { leaveOnRemoval, useClosingGaps } from './motion.ts';
import { describeForSystem, describeNotice } from './texts.ts';

const LIFETIME_MS = 8000;
/** How soon it tries again if someone is on a notice, who must not lose it under their hands. */
const STILL_USED_MS = 1000;
const MAX_SHOWN = 3;

/** What a notice opens. No chat can have the key of the security screen, because of the "#". */
const linkTo = (chat: string) => (chat === SECURITY_LINK ? SECURITY_LINK : peerLink(chat));

interface Shown {
  chat: string;
  title: string;
  text: string;
  /** How many security warnings it stands for. */
  count?: number;
}

/**
 * News about the same chat keeps its place, so that nothing moves under the mouse. Security warnings
 * share one place too, so it says how many there are, and other notices never push it out.
 */
export function withNotice(all: Shown[], next: Shown): Shown[] {
  const old = all.find(({ chat }) => chat === next.chat);
  if (old) {
    const count = (old.count ?? 1) + 1;
    const news =
      next.chat === SECURITY_LINK
        ? {
            ...next,
            title: `${String(count)} security warnings`,
            text: 'Open the Security page to see all of them.',
            count,
          }
        : next;
    return all.map((one) => (one === old ? news : one));
  }
  const isTooMany = all.length >= MAX_SHOWN;
  const oldest = isTooMany ? all.find(({ chat }) => chat !== SECURITY_LINK) : undefined;
  return [...all.filter((one) => one !== oldest), next];
}

/**
 * Tells about new messages, requests and groups while the page is open. For a closed one, see
 * push.ts. Screen readers hear about them from ChatScreen, so this is not announced again.
 */
export function Notices({ client, openChat }: { client: ChatClient; openChat: string | null }) {
  const [shown, setShown] = useState<Shown[]>([]);
  const list = useRef<HTMLUListElement>(null);
  useClosingGaps(list);
  const open = useRef(openChat);
  useEffect(() => {
    open.current = openChat;
  }, [openChat]);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const remove = (notice: Shown) => {
      setShown((all) => all.filter((other) => other !== notice));
    };
    const tell = async (notice: Notice) => {
      const settings = await client.settings();
      if (!isWanted(notice, settings)) return;
      const isSecurity = notice.kind === 'security';
      const chat = isSecurity ? SECURITY_LINK : notice.chat;
      const next = { chat, ...describeNotice(notice, settings) };
      const outside = { chat, ...describeForSystem(notice, settings) };
      if (!document.hasFocus() && settings.usesSystem && showInSystem(outside)) return;
      const isSeen = open.current === chat && document.visibilityState === 'visible';
      if (isSeen) return;
      setShown((all) => withNotice(all, next));
      if (isSecurity) return; // Stays until the user has dealt with it.
      const leaveAfter = (delay: number) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (list.current?.querySelector('li:is(:hover, :focus-within)'))
            leaveAfter(STILL_USED_MS);
          else remove(next);
        }, delay);
        timers.add(timer);
      };
      leaveAfter(LIFETIME_MS);
    };
    const stop = client.onNotice((notice) => {
      // It only informs. The message itself is saved and counted as unread.
      void tell(notice).catch(() => undefined);
    });
    return () => {
      stop();
      timers.forEach(clearTimeout);
    };
  }, [client]);

  const dismiss = (chat: string, clicks: number) => {
    // Pressed with the keyboard or a screen reader, it is gone at once.
    list.current?.toggleAttribute('data-still', clicks === 0);
    setShown((all) => all.filter((other) => other.chat !== chat));
  };

  return (
    <ul ref={list} className="notices">
      {shown
        .filter(({ chat }) => chat !== openChat)
        .map(({ chat, title, text }) => (
          <li
            key={chat}
            ref={leaveOnRemoval}
            className={chat === SECURITY_LINK ? 'is-security' : ''}
          >
            <button
              type="button"
              className="notice-text"
              onClick={({ detail }) => {
                dismiss(chat, detail);
                location.hash = linkTo(chat);
              }}
            >
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={({ currentTarget, detail }) => {
                focusNext(currentTarget);
                dismiss(chat, detail);
              }}
            >
              <Icon name="close" />
              <span className="visually-hidden">Dismiss</span>
            </button>
          </li>
        ))}
    </ul>
  );
}

/** The button is about to disappear, and the keyboard should not start at the top again. */
function focusNext(button: HTMLElement) {
  const others = document.querySelectorAll<HTMLElement>('.notices > :not([inert]) > .icon-button');
  const all = [...others];
  const index = all.indexOf(button);
  (all[index + 1] ?? all[index - 1] ?? document.getElementById('conversations'))?.focus();
}

function isWanted({ kind, chat }: Notice, settings: Settings): boolean {
  if (kind === 'security') return true;
  if (kind === 'group') return settings.notifiesGroups;
  if (kind !== 'message') return settings.notifiesRequests;
  return groupIdOf(chat) === undefined ? settings.notifiesMessages : settings.notifiesGroups;
}

export const hasSystemNotices = () => 'Notification' in window;

/** Returns false if the browser does not allow it. */
export function showInSystem({ chat, title, text }: Shown): boolean {
  if (!hasSystemNotices() || Notification.permission !== 'granted') return false;
  try {
    // The tag replaces an older one about the same chat. Security warnings all stay.
    const tag = chat === SECURITY_LINK ? '' : `${APP_NAME}/${chat}`;
    const notification = new Notification(title, { body: text, tag });
    notification.onclick = () => {
      window.focus();
      location.hash = linkTo(chat);
      notification.close();
    };
    return true;
  } catch {
    return false; // Phones only allow it through a service worker.
  }
}
