(() => {
  let running = false;
  let cancelled = false;

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const unique = (values) => [...new Set(values.map(normalize).filter(Boolean))];

  // Ссылка на трек в VK: /audio<owner>_<id>[_<hash>], у сообществ owner отрицательный.
  const VK_TRACK_HREF = /^\/audio-?\d+_\d+/;
  const VK_ARTIST_HREF = /^\/artist\//;

  function source() {
    return location.hostname === 'music.yandex.ru' ? 'yandex' : 'vk';
  }

  function visible(element) {
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
  }

  function yandexTracks() {
    // У Яндекс Музыки классы регулярно меняются, но ссылки на трек и артиста
    // остаются стабильнее. Ищем пары по ним, поднимаясь к общему контейнеру.
    const trackLinks = document.querySelectorAll('a[href*="/track/"]');
    const found = [];
    for (const link of trackLinks) {
      const title = normalize(link.textContent);
      if (!title || !visible(link)) continue;
      let row = link.parentElement;
      let artist = '';
      for (let level = 0; row && level < 7; level += 1, row = row.parentElement) {
        const artists = unique([...row.querySelectorAll('a[href*="/artist/"]')]
          .map((element) => element.textContent));
        if (artists.length) {
          artist = artists.join(', ');
          break;
        }
      }
      if (title && artist) found.push(`${artist} – ${title}`);
    }
    return unique(found);
  }

  function vkIsArtistLink(anchor) {
    const href = anchor.getAttribute('href') || '';
    if (VK_ARTIST_HREF.test(href)) return true;
    // Исполнителей без страницы VK отдаёт ссылкой на поиск: /audio?performer=1&q=…
    try {
      const url = new URL(href, location.origin);
      return url.pathname === '/audio' && url.searchParams.has('performer');
    } catch (_) {
      return false;
    }
  }

  function insideFixedPlayer(element) {
    // Нижний плеер тоже содержит ссылки на трек и исполнителя, но это не строка
    // списка: играющий трек мог быть запущен из радио и не быть в «Моей музыке».
    for (let node = element, level = 0; node && level < 14; level += 1, node = node.parentElement) {
      if (getComputedStyle(node).position === 'fixed') return true;
    }
    return false;
  }

  function vkTracks() {
    // VK раздаёт сгенерированные классы (vkit-…), которые меняются с каждой
    // сборкой, и больше не проставляет data-testid. Поэтому опираемся только на
    // ссылки: трек — /audio<owner>_<id>, исполнитель — /artist/… либо
    // /audio?performer=… Структуру строки не предполагаем: поднимаемся от
    // ссылки на трек до ближайшего предка, в котором есть ссылка на артиста.
    const found = [];
    for (const link of document.querySelectorAll('a[href]')) {
      if (!VK_TRACK_HREF.test(link.getAttribute('href') || '')) continue;
      const title = normalize(link.textContent);
      if (!title || !visible(link)) continue;
      if (insideFixedPlayer(link)) continue;

      let artist = '';
      let row = link.parentElement;
      for (let level = 0; row && level < 7; level += 1, row = row.parentElement) {
        const artists = unique([...row.querySelectorAll('a[href]')]
          .filter(vkIsArtistLink)
          .map((element) => element.textContent));
        if (artists.length) {
          artist = artists.join(', ');
          break;
        }
      }
      if (artist) found.push(`${artist} – ${title}`);
    }
    return unique(found);
  }

  function collect() {
    return source() === 'yandex' ? yandexTracks() : vkTracks();
  }

  function scrollTarget() {
    const virtuosoScroller = document.querySelector('[data-virtuoso-scroller="true"]');
    if (virtuosoScroller) return virtuosoScroller;

    const rows = document.querySelectorAll('a[href*="/track/"]');
    const candidates = new Map();
    for (const row of rows) {
      let parent = row.parentElement;
      for (let level = 0; parent && level < 8; level += 1, parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (parent.scrollHeight > parent.clientHeight + 60 && /(auto|scroll)/.test(style.overflowY)) {
          candidates.set(parent, (candidates.get(parent) || 0) + 1);
        }
      }
    }
    const best = [...candidates.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return best || document.scrollingElement;
  }

  function scrollYandexList() {
    const amount = Math.max(Math.floor(window.innerHeight * 0.82), 420);
    const primaryTarget = scrollTarget();

    // React Virtuoso — компонент, которым Яндекс Музыка виртуализирует список.
    // Именно этот элемент должен получить изменение scrollTop, иначе новые строки
    // не будут отрисованы.
    if (primaryTarget?.dataset.virtuosoScroller === 'true') {
      const before = primaryTarget.scrollTop;
      const maxTop = primaryTarget.scrollHeight - primaryTarget.clientHeight;
      primaryTarget.scrollTop = Math.min(before + amount, maxTop);
      primaryTarget.dispatchEvent(new Event('scroll', { bubbles: true }));
      return {
        moved: primaryTarget.scrollTop !== before,
        atEnd: primaryTarget.scrollTop >= maxTop - 2
      };
    }

    const targets = new Set([document.scrollingElement, primaryTarget]);
    const links = document.querySelectorAll('a[href*="/track/"]');

    // Берём ближайший реально прокручиваемый предок каждой строки. На Яндекс
    // Музыке он может меняться между версиями интерфейса.
    for (const link of links) {
      let parent = link.parentElement;
      for (let level = 0; parent && level < 10; level += 1, parent = parent.parentElement) {
        if (parent.scrollHeight > parent.clientHeight + 40) {
          targets.add(parent);
          break;
        }
      }
    }

    let moved = false;
    for (const target of targets) {
      if (!target || target.scrollHeight <= target.clientHeight + 20) continue;
      const before = target.scrollTop;
      target.scrollTop = Math.min(target.scrollTop + amount, target.scrollHeight);
      moved ||= target.scrollTop !== before;
    }
    // Иногда основной скролл обрабатывается самой страницей, а не контейнером.
    window.scrollBy(0, amount);
    return { moved, atEnd: false };
  }

  async function advanceVk() {
    // «Моя музыка» прокручивается самим окном и догружает примерно по 20 строк
    // при достижении низа; уже отрисованные строки остаются в DOM. Поэтому
    // прыгаем вниз и ждём, пока документ вырастет.
    const doc = document.scrollingElement || document.documentElement;
    const heightBefore = doc.scrollHeight;
    doc.scrollTop = doc.scrollHeight;
    window.dispatchEvent(new Event('scroll'));

    for (let waited = 0; waited < 3000; waited += 250) {
      await delay(250);
      if (cancelled) return { grew: false };
      if (doc.scrollHeight > heightBefore) return { grew: true };
    }
    return { grew: false };
  }

  async function exportTracks() {
    running = true;
    cancelled = false;
    const all = new Set();
    const isYandex = source() === 'yandex';
    const maxStaleSteps = isYandex ? 20 : 3;
    let staleSteps = 0;
    let lastCount = 0;

    for (let step = 0; step < 900 && !cancelled; step += 1) {
      for (const track of collect()) all.add(track);
      if (all.size !== lastCount) {
        lastCount = all.size;
        staleSteps = 0;
        chrome.runtime.sendMessage({ type: 'EXPORT_PROGRESS', count: all.size });
      } else {
        staleSteps += 1;
      }
      if (staleSteps >= maxStaleSteps) break;

      if (isYandex) {
        const { moved, atEnd } = scrollYandexList();
        await delay(moved ? 850 : 1100);
        if (atEnd) break;
      } else {
        const { grew } = await advanceVk();
        // Низ списка: высота больше не растёт и новых строк не появилось.
        if (!grew && staleSteps > 0) break;
      }
    }

    for (const track of collect()) all.add(track);
    running = false;
    chrome.runtime.sendMessage({ type: 'EXPORT_DONE', tracks: [...all], cancelled });
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === 'PING') {
      respond({ ok: true });
      return;
    }
    if (message.type === 'START_EXPORT') {
      if (running) {
        respond({ ok: false, error: 'Сбор уже выполняется.' });
      } else {
        exportTracks().catch((error) => {
          running = false;
          chrome.runtime.sendMessage({ type: 'EXPORT_DONE', tracks: [], cancelled: true });
          console.error('Music export failed:', error);
        });
        respond({ ok: true });
      }
    }
    if (message.type === 'STOP_EXPORT') {
      cancelled = true;
      respond({ ok: true });
    }
  });
})();
