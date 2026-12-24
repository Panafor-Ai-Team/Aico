// oxlint-disable-next-line stylex-migration/no-emotion-styles -- Table renders header/body cells without semantic class hooks
import { createStaticStyles } from '@lobehub/ui';

/** Visual language shared by the organization workspace pages. */
export const orgStyles = createStaticStyles(({ css, cssVar }) => ({
  cardGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;

    @media (min-width: 960px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
  cardLink: css`
    display: block;
    color: inherit;
    text-decoration: none;
  `,
  dangerCard: css`
    border-color: ${cssVar.colorErrorBorder} !important;

    background: ${cssVar.colorErrorBg} !important;
  `,
  dangerTitle: css`
    color: ${cssVar.colorError} !important;
  `,
  h1: css`
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    line-height: 1.3;
  `,
  h2: css`
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.5;
  `,
  h3: css`
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.5;
  `,
  iconBox: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;

    width: 36px;
    height: 36px;

    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillSecondary};
    border-radius: 8px;
  `,
  hint: css`
    margin: 0;
    font-size: 12px;
    font-weight: 400;
    line-height: 1.7;
    color: ${cssVar.colorTextTertiary};
  `,
  kpi: css`
    font-size: 21px !important;
    font-weight: 700 !important;
    line-height: 1.3 !important;
  `,
  ltrIcon: css`
    &:dir(ltr) svg {
      transform: scaleX(-1);
    }
  `,
  rtlIcon: css`
    &:dir(rtl) svg {
      transform: scaleX(-1);
    }
  `,
  stepBadge: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;

    width: 24px;
    height: 24px;

    font-size: 12px;
    color: ${cssVar.colorTextSecondary};

    border: 1px solid ${cssVar.colorBorder};
    border-radius: 999px;
  `,
  surface: css`
    min-width: 0;
    overflow-wrap: anywhere;
  `,
  table: css`
    thead th {
      font-size: 12px !important;
      font-weight: 500 !important;
      color: ${cssVar.colorTextTertiary} !important;
      white-space: nowrap;
    }

    tbody td {
      font-size: 13px !important;
    }
  `,
  tabsBar: css`
    overflow-x: auto;
    overflow-y: hidden;
    min-width: 0;
    max-width: 100%;

    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  `,
}));
