// Which devices may connect to this computer: those that ask, those that may, and who came lately.
import { api } from './api.js';
import { t } from './i18n.js';
import { el, segmentedField } from './panel-stream.js';

const ASK_AGAIN_MS = 3000;
const LOG_LINES = 10;

export function renderDevices(content) {
  const box = el('details', null, 'devices');
  const list = el('div');
  const problem = el('p', null, 'sub');
  problem.setAttribute('role', 'alert');
  problem.hidden = true;
  box.append(el('summary', t('devices.title')), problem, list);
  box.hidden = true; // a phone, or a host in Direct mode, has no such list
  content.append(box);
  let timer = null;
  let shown = '';

  const say = (error) => {
    problem.hidden = !error;
    problem.textContent = error?.message || '';
  };
  const button = (text, label, onclick) => {
    const made = el('button', text);
    made.type = 'button';
    if (label) made.setAttribute('aria-label', label);
    made.onclick = onclick;
    return made;
  };
  const row = (text, sub, ...buttons) => {
    const made = el('div', null, 'field');
    const name = el('span', text);
    if (sub) name.append(el('small', sub));
    made.append(name);
    if (buttons.length) {
      const group = el('div', null, 'segmented');
      group.append(...buttons);
      made.append(group);
    }
    return made;
  };

  async function change(body) {
    try {
      render(await api('/api/devices', 'POST', body));
      say();
    } catch (error) {
      say(error);
      shown = '';
      void refresh();
    }
  }

  function render(data) {
    // A button that is made anew under the finger takes no press.
    const now = JSON.stringify({ ...data, asking: data.asking.map(({ id }) => id) });
    if (now === shown) return;
    shown = now;
    const removeButton = ({ id, name }) => {
      const made = button(t('devices.remove'), `${t('devices.remove')}: ${name}`, () => {
        if (made.dataset.sure) return void change({ remove: id });
        made.dataset.sure = '1';
        made.textContent = t('devices.removeSure');
        made.setAttribute('aria-label', `${t('devices.removeSure')} ${name}`);
      });
      return made;
    };
    const time = new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: 'short', timeStyle: 'short' });
    list.replaceChildren(
      ...data.asking.map(({ id, name, number }) => row(t('devices.wants', { name }), t('devices.number', { number }),
        button(t('devices.refuse'), `${t('devices.refuse')}: ${name}`, () => change({ refuse: id })),
        button(t('devices.allow'), `${t('devices.allow')}: ${name}`, () => change({ allow: id })))),
      el('p', t(data.on ? 'devices.desc' : 'devices.descOff'), 'sub'),
      ...data.allowed.map((device) => row(device.name, device.here ? t('devices.here') : '', ...(device.here ? [] : [removeButton(device)]))),
    );
    segmentedField(list, t('devices.new'), [['on', t('devices.ask')], ['off', t('devices.letIn')]], data.on ? 'on' : 'off',
      (value) => change({ on: value === 'on' }));
    if (!data.log.length) return;
    const log = el('dl', null, 'readings');
    for (const { at, name, what } of data.log.slice(0, LOG_LINES)) {
      log.append(el('dt', time.format(at * 1000)), el('dd', `${name} · ${t(`devices.was.${what}`)}`));
    }
    list.append(log);
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      const data = await api('/api/devices');
      if (!box.isConnected) return;
      render(data);
      if (box.hidden && data.asking.length) box.open = true;
      box.hidden = false;
    } catch {
      return; // the picture tells when the computer is gone
    }
    if (box.open) timer = setTimeout(refresh, ASK_AGAIN_MS);
  }
  box.ontoggle = () => {
    if (!box.open) return clearTimeout(timer);
    void refresh();
    box.scrollIntoView({ block: 'nearest' });
  };
  void refresh();
  return () => clearTimeout(timer);
}
