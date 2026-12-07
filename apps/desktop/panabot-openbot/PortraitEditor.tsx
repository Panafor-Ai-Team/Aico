import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@openbot/ui';
import { createMemo, createSignal, For, Show } from 'solid-js';

import type { PanabotPortrait } from '../src/common/panabot/contracts';
import { PORTRAIT_IMAGE_MAX_LENGTH, PORTRAIT_IMAGE_PATTERN } from '../src/common/panabot/portrait';
import { AgentPortrait } from './AgentPortrait';
import { avatarLook, portraitColors, portraitOptions } from './reactGuest.js';

type PortraitOptionKey = keyof typeof portraitOptions;
type PortraitValue = (typeof portraitOptions)[PortraitOptionKey][number];

const en = {
  autoColor: 'Auto',
  characterTab: 'Character',
  choosePhoto: 'Upload photo',
  color: 'Color',
  customColor: 'Custom color',
  face: 'Expression',
  glasses: 'Glasses',
  hat: 'Hat',
  photoError: 'Could not read image. Choose a PNG, JPG, or WebP file.',
  photoHint: 'PNG, JPG, or WebP — cropped to a square automatically.',
  photoTab: 'Custom photo',
  removePhoto: 'Remove photo',
  reset: 'Restore automatic avatar',
  shape: 'Shape',
  title: 'Agent avatar',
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
  autoColor: 'خودکار',
  characterTab: 'کاراکتر',
  choosePhoto: 'انتخاب عکس از سیستم',
  color: 'رنگ کاراکتر',
  customColor: 'رنگ دلخواه',
  face: 'حالت چهره',
  glasses: 'عینک',
  hat: 'کلاه',
  photoError: 'فایل تصویر معتبر نبود. یک تصویر PNG، JPG یا WebP انتخاب کنید.',
  photoHint: 'فرمت PNG، JPG یا WebP — به‌صورت خودکار مربعی و بهینه می‌شود.',
  photoTab: 'عکس دلخواه',
  removePhoto: 'حذف عکس',
  reset: 'بازگشت به آواتار خودکار',
  shape: 'شکل',
  title: 'پروفایل و آواتار ایجنت',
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
  autoColor: 'Auto',
  characterTab: 'Personnage',
  choosePhoto: 'Importer une photo',
  color: 'Couleur',
  customColor: 'Couleur personnalisée',
  face: 'Expression',
  glasses: 'Lunettes',
  hat: 'Chapeau',
  photoError: 'Impossible de lire l’image. Choisissez un fichier PNG, JPG ou WebP.',
  photoHint: 'PNG, JPG ou WebP — recadré automatiquement en carré.',
  photoTab: 'Photo personnalisée',
  removePhoto: 'Supprimer la photo',
  reset: 'Rétablir l’avatar automatique',
  shape: 'Forme',
  title: 'Avatar de l’agent',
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

function compressAvatarImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = Math.floor((img.naturalWidth - side) / 2);
        const sy = Math.floor((img.naturalHeight - side) / 2);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        let dataUrl = canvas.toDataURL('image/webp', 0.86);
        if (!PORTRAIT_IMAGE_PATTERN.test(dataUrl) || dataUrl.length > PORTRAIT_IMAGE_MAX_LENGTH) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        }
        if (!PORTRAIT_IMAGE_PATTERN.test(dataUrl) || dataUrl.length > PORTRAIT_IMAGE_MAX_LENGTH) {
          throw new Error('Image too large');
        }
        resolve(dataUrl);
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image'));
    };
    img.src = url;
  });
}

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
  const [mode, setMode] = createSignal<'character' | 'photo'>(
    props.portrait?.customImage ? 'photo' : 'character',
  );
  const [photoError, setPhotoError] = createSignal<string | null>(null);
  let fileInput: HTMLInputElement | undefined;

  const updateCharacter = (patch: Partial<PanabotPortrait>) => {
    const base = { ...props.portrait };
    delete base.customImage;
    const next: PanabotPortrait = { ...base, ...patch };
    if (!next.color) delete next.color;
    props.onChange(Object.keys(next).length ? next : null);
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    try {
      const customImage = await compressAvatarImage(file);
      props.onChange({ ...props.portrait, customImage });
      setMode('photo');
    } catch {
      setPhotoError(copy().photoError);
    } finally {
      if (fileInput) fileInput.value = '';
    }
  };

  const removePhoto = () => {
    const next = { ...props.portrait };
    delete next.customImage;
    props.onChange(Object.keys(next).length ? next : null);
    setMode('character');
  };

  return (
    <div class="panabot-avatar-editor">
      <div class="panabot-avatar-header">
        <AgentPortrait
          class="panabot-avatar-preview"
          mood="idle"
          portrait={props.portrait}
          seed={props.seed}
        />
        <div class="panabot-avatar-header-copy">
          <span class="panabot-avatar-title">{copy().title}</span>
          <div class="panabot-avatar-mode-tabs" role="tablist">
            <button
              aria-selected={mode() === 'character'}
              class="panabot-studio-tab"
              data-active={mode() === 'character' ? '' : undefined}
              disabled={props.busy}
              role="tab"
              type="button"
              onClick={() => setMode('character')}
            >
              {copy().characterTab}
            </button>
            <button
              aria-selected={mode() === 'photo'}
              class="panabot-studio-tab"
              data-active={mode() === 'photo' ? '' : undefined}
              disabled={props.busy}
              role="tab"
              type="button"
              onClick={() => setMode('photo')}
            >
              {copy().photoTab}
            </button>
          </div>
        </div>
      </div>

      <Show
        when={mode() === 'character'}
        fallback={
          <div class="panabot-avatar-photo-panel">
            <input
              accept="image/png,image/jpeg,image/webp"
              class="panabot-sr-only"
              disabled={props.busy}
              ref={(el) => (fileInput = el)}
              type="file"
              onChange={(event) => void handlePhotoFile(event.currentTarget.files?.[0])}
            />
            <div class="panabot-studio-row">
              <Button
                disabled={props.busy}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => fileInput?.click()}
              >
                {copy().choosePhoto}
              </Button>
              <Show when={props.portrait?.customImage}>
                <Button
                  disabled={props.busy}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={removePhoto}
                >
                  {copy().removePhoto}
                </Button>
              </Show>
            </div>
            <p class="panabot-studio-muted">{copy().photoHint}</p>
            <Show when={photoError()}>
              {(message) => (
                <p class="panabot-avatar-error" role="alert">
                  {message()}
                </p>
              )}
            </Show>
          </div>
        }
      >
        <div class="panabot-avatar-fields">
          <div class="panabot-avatar-color-section">
            <span class="panabot-avatar-field-label">{copy().color}</span>
            <div class="panabot-avatar-swatches">
              <button
                aria-label={copy().autoColor}
                class="panabot-avatar-swatch panabot-avatar-swatch-auto"
                data-active={!props.portrait?.color ? '' : undefined}
                disabled={props.busy}
                title={copy().autoColor}
                type="button"
                onClick={() => updateCharacter({ color: undefined })}
              >
                {copy().autoColor}
              </button>
              <For each={portraitColors}>
                {(hex) => (
                  <button
                    aria-label={hex}
                    class="panabot-avatar-swatch"
                    data-active={props.portrait?.color?.toLowerCase() === hex ? '' : undefined}
                    disabled={props.busy}
                    style={{ '--swatch': hex }}
                    title={hex}
                    type="button"
                    onClick={() => updateCharacter({ color: hex })}
                  />
                )}
              </For>
              <label class="panabot-avatar-color-picker" title={copy().customColor}>
                <input
                  aria-label={copy().customColor}
                  disabled={props.busy}
                  type="color"
                  value={props.portrait?.color ?? '#3b82f6'}
                  onInput={(event) => updateCharacter({ color: event.currentTarget.value })}
                />
              </label>
            </div>
          </div>
          <PortraitSelect
            disabled={props.busy}
            label={copy().shape}
            mount={props.mount}
            names={copy().names}
            options={portraitOptions.type}
            value={look().type}
            onChange={(type) => updateCharacter({ type })}
          />
          <PortraitSelect
            disabled={props.busy}
            label={copy().face}
            mount={props.mount}
            names={copy().names}
            options={portraitOptions.face}
            value={look().face}
            onChange={(face) => updateCharacter({ face })}
          />
          <PortraitSelect
            disabled={props.busy}
            label={copy().hat}
            mount={props.mount}
            names={copy().names}
            options={portraitOptions.hat}
            value={look().hat}
            onChange={(hat) => updateCharacter({ hat })}
          />
          <PortraitSelect
            disabled={props.busy}
            label={copy().glasses}
            mount={props.mount}
            names={copy().names}
            options={portraitOptions.glasses}
            value={look().glasses}
            onChange={(glasses) => updateCharacter({ glasses })}
          />
          <Show when={props.portrait}>
            <Button
              disabled={props.busy}
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => props.onChange(null)}
            >
              {copy().reset}
            </Button>
          </Show>
        </div>
      </Show>
    </div>
  );
}
