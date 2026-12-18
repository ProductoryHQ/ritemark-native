export const isEstonian = (language?: string): boolean => language?.toLowerCase().startsWith('et') ?? false;

export function phoneWords(et: boolean) {
  return et ? {
    hello: (name: string) => `Tere! Mina olen ${name}. Küsi minult oma töö kohta, saada mulle häälsõnum või foto või vasta mu küsimusele. Vastan, kui Ritemark on arvutis avatud. Ma ei saada sinu nimel midagi kellelegi ega kustuta faile.`,
    approve: 'Kinnita', change: 'Muuda midagi', yes: 'Jah', no: 'Ei',
    approved: 'Kinnitatud', changed: 'Muuda midagi',
    cap: 'Tänane vastuste piir on täis. Kirjuta mulle homme uuesti.',
    failed: 'Ma ei saanud seekord vastata.',
    signFailed: 'Ma ei saanud faili allkirjastada.',
    stale: 'See küsimus ei oota enam vastust.',
    tooLong: 'Üle 10 minuti pikkuseid häälsõnumeid ma tekstiks ei tee.',
    tooLarge: 'Üle 20 MB suurust faili ma alla laadida ei saa.',
    voiceFailed: (windows: boolean) => windows
      ? 'Salvestasin su häälsõnumi, aga Windowsis ma seda veel tekstiks teha ei oska.'
      : 'Salvestasin su häälsõnumi, aga ei saanud seda tekstiks teha.',
    signed: (time: string, file: string) => `Allkirjastasid kell ${time}. See on failis ${file}. Ma pole seda kellelegi saatnud.`,
  } : {
    hello: (name: string) => `Hi, I'm ${name}. Ask me about your work, send me a voice note or a photo, or answer one of my questions. I answer while Ritemark is open on your computer. I never send anything to anyone on your behalf or delete your files.`,
    approve: 'Approve', change: 'Change something', yes: 'Yes', no: 'No',
    approved: 'Approved', changed: 'Change something',
    cap: "I've reached today's limit. Write to me again tomorrow.",
    failed: "I couldn't answer this time.",
    signFailed: "I couldn't sign the file.",
    stale: 'This question is no longer waiting for an answer.',
    tooLong: "I don't type out voice notes longer than 10 minutes.",
    tooLarge: "I can't download files larger than 20 MB.",
    voiceFailed: (windows: boolean) => windows
      ? "I saved your voice note, but I can't type it out on Windows yet."
      : "I saved your voice note, but I couldn't type it out.",
    signed: (time: string, file: string) => `Signed by you, ${time}. It's in ${file}. I haven't sent it to anyone.`,
  };
}
