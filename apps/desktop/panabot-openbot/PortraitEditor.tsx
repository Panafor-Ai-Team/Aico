import {
  Button,
  ChevronDown,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@openbot/ui';
import { createMemo, createSignal } from 'solid-js';

import type { PanabotPortrait } from '../src/common/panabot/contracts';
import { AgentPortrait } from './AgentPortrait';
import { avatarLook, portraitOptions } from './reactGuest.js';

type PortraitValue = NonNullable<PanabotPortrait[keyof PanabotPortrait]>;

const en = {
  face: 'Expression',
  glasses: 'Glasses',
  hat: 'Hat',
  reset: 'Restore automatic avatar',
  shape: 'Shape',
  title: 'Customize avatar',
  names: {
    alien: 'Alien',
    beanie: 'Beanie',
    beret: 'Beret',
    blob: 'Blob',
    cat: 'Cat',
    circle: 'Circle',
    cloud: 'Cloud',
    clover: 'Clover',
    crown: 'Crown',
    droid: 'Droid',
    drop: 'Drop',
    eyes: 'Eyes',
    flower: 'Flower',
    ghost: 'Ghost',
    hexagon: 'Hexagon',
    mech: 'Robot',
    mouth: 'Smile',
    none: 'None',
    party: 'Party hat',
    pebble: 'Pebble',
    pill: 'Capsule',
    puddle: 'Puddle',
    round: 'Round',
    shades: 'Sunglasses',
    square: 'Square',
    star: 'Star',
    triangle: 'Triangle',
  } satisfies Record<PortraitValue, string>,
};
const fa: typeof en = {
  face: 'حالت چهره',
  glasses: 'عینک',
  hat: 'کلاه',
  reset: 'بازگشت به آواتار خودکار',
  shape: 'شکل',
  title: 'شخصی‌سازی آواتار',
  names: {
    alien: 'فضایی',
    beanie: 'کلاه بافتنی',
    beret: 'کلاه بِرِه',
    blob: 'تودهٔ نرم',
    cat: 'گربه',
    circle: 'دایره',
    cloud: 'ابر',
    clover: 'شبدر',
    crown: 'تاج',
    droid: 'دروید',
    drop: 'قطره',
    eyes: 'چشم‌ها',
    flower: 'گل',
    ghost: 'روح',
    hexagon: 'شش‌ضلعی',
    mech: 'ربات',
    mouth: 'لبخند',
    none: 'بدون',
    party: 'کلاه جشن',
    pebble: 'سنگ‌ریزه',
    pill: 'کپسول',
    puddle: 'پهن',
    round: 'گرد',
    shades: 'آفتابی',
    square: 'مربع',
    star: 'ستاره',
    triangle: 'مثلث',
  },
};
const fr: typeof en = {
  face: 'Expression',
  glasses: 'Lunettes',
  hat: 'Chapeau',
  reset: 'Rétablir l’avatar automatique',
  shape: 'Forme',
  title: 'Personnaliser l’avatar',
  names: {
    alien: 'Extraterrestre',
    beanie: 'Bonnet',
    beret: 'Béret',
    blob: 'Forme souple',
    cat: 'Chat',
    circle: 'Cercle',
    cloud: 'Nuage',
    clover: 'Trèfle',
    crown: 'Couronne',
    droid: 'Droïde',
    drop: 'Goutte',
    eyes: 'Yeux',
    flower: 'Fleur',
    ghost: 'Fantôme',
    hexagon: 'Hexagone',
    mech: 'Robot',
    mouth: 'Sourire',
    none: 'Aucun',
    party: 'Chapeau de fête',
    pebble: 'Galet',
    pill: 'Capsule',
    puddle: 'Flaque',
    round: 'Rondes',
    shades: 'Lunettes de soleil',
    square: 'Carré',
    star: 'Étoile',
    triangle: 'Triangle',
  },
};

function PortraitSelect<Value extends PortraitValue>(props: {
  disabled: boolean;
  label: string;
  mount?: HTMLElement;
  onChange: (value: Value) => void;
  options: readonly Value[];
  names: Record<PortraitValue, string>;
  value: Value;
}) {
  const name = (option: Value | undefined) => (option ? props.names[option] : '');
  const [open, setOpen] = createSignal(false);
  let openingOnPointerDown = false;
  let touch = false;
  return (
    <div class="panabot-avatar-field">
      <span aria-hidden="true">{props.label}</span>
      <Select<Value>
        disabled={props.disabled}
        open={open()}
        optionTextValue={name}
        options={[...props.options]}
        placement="bottom-start"
        value={props.value}
        itemComponent={(item) => (
          <SelectItem item={item.item}>{name(item.item.rawValue)}</SelectItem>
        )}
        onChange={(value) => value && props.onChange(value)}
        onOpenChange={(next) => {
          if (!openingOnPointerDown) setOpen(next);
        }}
      >
        <SelectTrigger
          aria-label={props.label}
          size="sm"
          onClick={(event) => {
            if (event.detail > 0 && !touch) setOpen((current) => !current);
          }}
          onPointerDown={(event) => {
            touch = event.pointerType === 'touch';
            if (touch || event.button !== 0) return;
            // Let the click finish before a popup can receive its pointer-up.
            openingOnPointerDown = true;
            queueMicrotask(() => {
              openingOnPointerDown = false;
            });
          }}
        >
          <SelectValue<Value>>{(state) => name(state.selectedOption())}</SelectValue>
        </SelectTrigger>
        <SelectContent mount={props.mount} />
      </Select>
    </div>
  );
}

export function PortraitEditor(props: {
  busy: boolean;
  locale: string;
  mount?: HTMLElement;
  onChange: (portrait: PanabotPortrait | null) => void;
  portrait?: PanabotPortrait | null;
  seed: string;
}) {
  const copy = () => (props.locale.startsWith('fa') ? fa : props.locale.startsWith('fr') ? fr : en);
  const look = createMemo(() => avatarLook(props.seed, props.portrait));
  return (
    <details class="panabot-avatar-editor">
      <summary>
        <AgentPortrait
          class="panabot-avatar-preview"
          mood="idle"
          portrait={props.portrait}
          seed={props.seed}
        />
        <span>{copy().title}</span>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div class="panabot-avatar-fields">
        <PortraitSelect
          disabled={props.busy}
          label={copy().shape}
          mount={props.mount}
          names={copy().names}
          options={portraitOptions.type}
          value={look().type}
          onChange={(type) => props.onChange({ ...props.portrait, type })}
        />
        <PortraitSelect
          disabled={props.busy}
          label={copy().face}
          mount={props.mount}
          names={copy().names}
          options={portraitOptions.face}
          value={look().face}
          onChange={(face) => props.onChange({ ...props.portrait, face })}
        />
        <PortraitSelect
          disabled={props.busy}
          label={copy().hat}
          mount={props.mount}
          names={copy().names}
          options={portraitOptions.hat}
          value={look().hat}
          onChange={(hat) => props.onChange({ ...props.portrait, hat })}
        />
        <PortraitSelect
          disabled={props.busy}
          label={copy().glasses}
          mount={props.mount}
          names={copy().names}
          options={portraitOptions.glasses}
          value={look().glasses}
          onChange={(glasses) => props.onChange({ ...props.portrait, glasses })}
        />
        <Button
          disabled={props.busy || !props.portrait}
          type="button"
          variant="ghost"
          onClick={() => props.onChange(null)}
        >
          {copy().reset}
        </Button>
      </div>
    </details>
  );
}
