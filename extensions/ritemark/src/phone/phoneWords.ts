export const isEstonian = (language?: string): boolean => language?.toLowerCase().startsWith('et') ?? false;

export function isDraftApproval(options: readonly string[]): boolean {
  return options.length === 2 && options.some(option => /^(approve|kinnita)$/i.test(option))
    && options.some(option => /^(change something|muuda midagi)$/i.test(option));
}

export function phoneWords(et: boolean) {
  return et ? {
    hello: (first: string | undefined, name: string, folder: string) => `${first ? `Tere, ${first}! Siin ${name}.` : `Tere! Siin ${name}.`} Kirjuta mulle nagu kolleegile. Proovi näiteks:
• „Mis me eile tegime?"
• häälsõnum teel olles
• foto tahvlist

Panen kõik kausta ${folder}. Vastan, kui Ritemark on arvutis lahti. Ma ei saada midagi kellelegi teisele ega kustuta faile.`,
    approve: 'Kinnita', change: 'Muuda midagi', yes: 'Jah', no: 'Ei',
    approveLine: (_name: string, file: string) => `Kinnita allkirjastab faili ${file} sinu kaustas. Kellelegi midagi ei saadeta.`,
    missingQuestion: 'Seda küsimust siin enam pole.',
    approved: 'Kinnitatud', changed: 'Muuda midagi',
    cap: 'Tänane vastuste piir on täis, nii et sellele ma ei vasta. Kirjuta homme uuesti või küsi minult arvutis Ritemarkis.',
    failed: 'Midagi läks valesti ja ma ei saanud vastata. Saada see uuesti või küsi minult arvutis Ritemarkis.',
    signFailed: (file: string) => `Ma ei saanud faili ${file} allkirjastada, nii et see pole veel allkirjastatud. Kirjuta „kinnita", et uuesti proovida.`,
    stale: 'See küsimus on juba suletud, nii et midagi ei muutunud.',
    tooLong: 'See häälsõnum on üle 10 minuti pikk, nii pikka ma tekstiks ei tee. Saada see lühemate osadena.',
    tooLarge: 'See fail on üle 20 MB, nii suurt ei lase Telegram mul alla laadida. Pane see arvutis otse kausta.',
    voiceFailed: (windows: boolean, file: string) => windows
      ? `Salvestasin su häälsõnumi faili ${file}, aga Windowsis ma seda veel tekstiks teha ei oska.`
      : `Salvestasin su häälsõnumi faili ${file}, aga ei saanud seda tekstiks teha.`,
    whatToChange: 'Mida muuta?',
    signed: (time: string, file: string) => `Allkirjastasid kell ${time}. See on failis ${file}. Ma pole seda kellelegi saatnud.`,
  } : {
    hello: (first: string | undefined, name: string, folder: string) => `${first ? `Hi ${first}, it's ${name}.` : `Hi, it's ${name}.`} Text me here like you'd text a colleague. Try:
• "What did we do yesterday?"
• a voice note on the way somewhere
• a photo of a whiteboard

I put everything into the ${folder} folder. I answer while Ritemark is open on your computer. I never send anything to anyone else, and I never delete files.`,
    approve: 'Approve', change: 'Change something', yes: 'Yes', no: 'No',
    approveLine: (_name: string, file: string) => `Approve signs ${file} in your folder. Nothing is sent to anyone.`,
    missingQuestion: 'That question is no longer here.',
    approved: 'Approved', changed: 'Change something',
    cap: "That's my limit for today, so I can't answer this one. Write again tomorrow, or ask me in Ritemark on your computer.",
    failed: "Something went wrong and I couldn't answer. Send it again, or ask me in Ritemark on your computer.",
    signFailed: (file: string) => `I couldn't sign ${file}, so it isn't signed yet. Write "approve" to try again.`,
    stale: 'That question is already closed, so nothing changed.',
    tooLong: 'This voice note is over 10 minutes, longer than I can type out. Send it in shorter parts.',
    tooLarge: 'This file is over 20 MB, more than Telegram lets me download. Put it in the folder on your computer instead.',
    voiceFailed: (windows: boolean, file: string) => windows
      ? `I saved your voice note as ${file}, but I can't type it out on Windows yet.`
      : `I saved your voice note as ${file}, but I couldn't type it out.`,
    whatToChange: 'What should I change?',
    signed: (time: string, file: string) => `Signed by you, ${time}. It's in ${file}. I haven't sent it to anyone.`,
  };
}
