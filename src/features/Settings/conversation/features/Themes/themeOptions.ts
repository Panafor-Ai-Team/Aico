export const getThemeOptions = (
  themes: readonly { displayName: string; id: string }[],
  brandTheme: string,
) =>
  themes.map(({ displayName, id }) => ({
    // The renderer and existing settings both rely on the library's preset ID.
    label: id === 'lobe-theme' ? brandTheme : displayName,
    value: id,
  }));
