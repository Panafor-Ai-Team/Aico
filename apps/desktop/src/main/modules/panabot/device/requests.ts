function normalizeRequest(prompt: string) {
  return prompt
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[\s\u200C]+/gu, ' ')
    .trim()
    .replace(/[.!?؟]+$/u, '')
    .trimEnd();
}

const downloadRequests = [
  /^(?:وصل شو به (?:همین )?سیستمم? و )?ببین (?:توی?|در) پوشه (?:ی )?دانلود(?:م| من)? چی(?:ا|زهایی)? هست(?:ن|ند)?$/u,
  /^(?:لیست|فهرست) (?:فایل ?های )?(?:پوشه (?:ی )?)?دانلود(?:م| من)? (?:رو|را) (?:بده|نشون بده|نشان بده)$/u,
  /^(?:list (?:the contents of )?(?:my |the )?downloads(?: folder)?|what(?:['’]s| is) (?:in|inside) (?:my |the )?downloads(?: folder)?)$/u,
  /^(?:liste (?:les fichiers de )?mes téléchargements|qu['’]est-ce qu['’]il y a dans (?:mon dossier )?téléchargements)$/u,
];

export function isDownloadsListRequest(prompt: string) {
  const request = normalizeRequest(prompt);
  return downloadRequests.some((pattern) => pattern.test(request));
}

const documentRequests = [
  {
    content: 'این یک فایل متنی آزمایشی است.\n',
    label: 'فایل متنی در پوشهٔ Documents ساخته شد',
    pattern:
      /^(?:توی?|در) پوشه (?:ی )?(?:داکیومنت(?:م| من)?|documents|اسناد(?:م| من)?) (?:روی? همین سیستم )?(?:یه|یک) فایل (?:تستی متنی?|متنی (?:تستی|آزمایشی)) بساز$/u,
  },
  {
    content: 'This is a test text file.\n',
    label: 'Created a text file in Documents',
    pattern:
      /^(?:create|make) (?:a )?test (?:text|\.txt) file in (?:my |the )?documents(?: folder)?$/u,
  },
  {
    content: 'Ceci est un fichier texte de test.\n',
    label: 'Fichier texte créé dans le dossier Documents',
    pattern: /^crée (?:un )?fichier texte de test dans (?:mes |mon dossier )?documents$/u,
  },
];

export function testDocumentRequest(prompt: string, runId: string) {
  const request = normalizeRequest(prompt);
  const match = documentRequests.find(({ pattern }) => pattern.test(request));
  return (
    match && {
      content: match.content,
      label: match.label,
      name: 'PanaBot-test-' + runId.slice(0, 8) + '.txt',
    }
  );
}
