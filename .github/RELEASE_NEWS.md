## Spotify account and mini-player

- Connect a Spotify Premium account from the mini-player's **Accounts** panel. Authorization uses PKCE; the Client Secret is never requested or stored.
- The connected account is remembered between launches: **Disconnect** is shown instead of **Connect** until you actually disconnect.
- The card reads Spotify's exact position and duration, advances the clock between reads when opened mid-song, and seeks with the progress bar or the new **−10**/**+10** buttons.
- Seeking also works for bundled tracks, the macOS Spotify and Apple Music readers, Deezer, and browser readers that expose their media element.

## Restart Capri

- **Restart Capri** is available in the tray menu and the circular menu. It writes pending settings, stops what Capri started and relaunches the same installation, so local source changes are loaded.

## Languages

- French, English and Russian message tables stay aligned. Russian plural forms are supported alongside the two-form French and English entries, and `npm run lang:audit` reports any missing key.
