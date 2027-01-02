// Alles hier ist erfunden. Die Liste der offenen Punkte, wie die Routine sie schreibt.

export const LISTE = `---
tags: [notizbuch]
---
# Offene Punkte

Stand 04.01.2027, 07:15. Diese Liste schreibt die Routine morgens und abends neu. Abhaken geht in der Notizbuch-App unter To-Dos, hier ist sie nur zum Ansehen. %%stand:2027-01-04T07:15 briefing:2027-01-04%%

## Vermutlich erledigt
- [ ] Muster am Mo 14.12. zusagen (25.11., Mails) %%punkt:1a2b3c4d quelle:[[2026-11-25]] seit:2026-11-25 frist:2026-12-14%%
  - Grund: Der Termin am 14.12. ist vorbei.

## Musterplanung
- [ ] Liste A einspielen (22.12.) %%punkt:5e6f7a8b quelle:[[2026-12-22]] seit:2026-12-16%%
  - Antwort (23.12.): mache ich im Jänner
- [ ] Plan B ablegen (23.12.) %%punkt:3a4b5c6d quelle:[[2026-12-23]] seit:2026-12-23%%

## Zuletzt abgehakt
- [x] Dach messen (22.12., Beispielhaus) %%punkt:9c0d1e2f quelle:[[2026-12-22]] am:2027-01-03%%
  - Grund: Laut Tagesabschluss vom 30.12. erledigt.
`;

/** Dieselbe Liste neu geschrieben: andere Reihenfolge, ein neuer Punkt, 1a2b3c4d mit anderem Text, 9c0d1e2f fehlt. */
export const NEU_GESCHRIEBEN = `---
tags: [notizbuch]
---
# Offene Punkte

Stand 04.01.2027, 19:00. %%stand:2027-01-04T19:00 briefing:2027-01-04%%

## Musterplanung
- [ ] Angebot für Max Beispiel schreiben (04.01.) %%punkt:7e8f9a0b quelle:[[2027-01-04]] seit:2027-01-04%%
- [ ] Plan B ablegen (23.12.) %%punkt:3a4b5c6d quelle:[[2026-12-23]] seit:2026-12-23%%
- [ ] Liste A einspielen (22.12.) %%punkt:5e6f7a8b quelle:[[2026-12-22]] seit:2026-12-16%%

## Vermutlich erledigt
- [ ] Muster für Januar zusagen (25.11., Mails) %%punkt:1a2b3c4d quelle:[[2026-11-25]] seit:2026-11-25%%
  - Grund: Der Termin ist vorbei.
`;
