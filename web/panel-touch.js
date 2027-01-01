// How fingers work on this phone: as a trackpad or right where they touch, with or without mouse buttons, and what each gesture does.
import { t } from './i18n.js';
import { el, segmentedField } from './panel-stream.js';

/** Pairs of text keys, [what the fingers do, what happens], for the computer or phone at the other end. */
export function gestures(touch, hostOS) {
  const phone = hostOS === 'android';
  if (touch === 'direct') {
    return phone
      ? [['guide.fingers', 'guide.likeThere']]
      : [['guide.tap', 'guide.clickThere'], ['guide.hold', 'guide.rightClick'], ['guide.holdSlide', 'guide.drag'],
        ['guide.twoSlide', 'guide.scroll'], ['guide.spread', 'guide.zoom'], ['guide.slide', 'guide.pan']];
  }
  return [
    ['guide.slide', 'guide.pointer'], ['guide.tap', 'guide.click'],
    ['guide.twoTap', 'guide.rightClick'], ['guide.holdSlide', 'guide.drag'],
    ['guide.twoSlide', 'guide.scroll'], ['guide.spread', 'guide.zoom'],
    ['guide.threeUp', phone ? 'combo.recents' : 'guide.windows'],
    ['guide.threeDown', phone ? 'combo.notifications' : 'combo.show-desktop'],
    phone ? ['guide.threeRight', 'combo.back'] : ['guide.threeSide', 'guide.desktops'],
  ];
}

export function renderTouchPanel({ content, hostOS, touch, dock, setTouch, setDock }) {
  const guide = el('dl', null, 'touchGuide');
  const zoomed = el('p', t('guide.zoomed'), 'sub');
  const fill = (now) => {
    zoomed.hidden = now === 'direct';
    guide.replaceChildren(...gestures(now, hostOS).flatMap(([how, what]) => [el('dt', t(how)), el('dd', t(what))]));
  };
  segmentedField(content, t('guide.mode'), [['mouse', t('guide.trackpad')], ['direct', t('bar.touch')]], touch === 'direct' ? 'direct' : 'mouse', (value) => {
    setTouch(value);
    fill(value);
  }).classList.add('stacked');
  segmentedField(content, t('mouse.controls'), [['off', t('guide.hidden')], ['small', t('guide.small')], ['large', t('guide.large')]], dock, setDock).classList.add('stacked');
  content.append(el('div', null, 'panelDivider'), el('h2', t('guide.title'), 'touchGuideTitle'), guide, zoomed);
  fill(touch);
}
