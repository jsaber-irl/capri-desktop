## New Features

### Connect Four Game
Introduced Connect Four as a new playable game in Capri, featuring complete gameplay mechanics and integrated chat interactions.

- **Game Mechanics:** Implemented board initialization, token dropping, turn management, and win detection.
- **Gameplay Integration:** Integrated Connect Four into the game interface, allowing players to compete against Capri.
- **Chat Integration:** Added support for game commands, column selection, and contextual responses based on game outcomes.
- **Game Menu:** Added Connect Four to the available games in the Ring Tabs menu.

### Hologram Mode
Implemented hologram mode functionality across Capri's components, ensuring consistent behavior while the hologram is active.

- **Component State Management:** Introduced a paused state for the Heart, Panel, Speech, and other components to manage their behavior during hologram mode.
- **Interaction Handling:** Updated components to prevent unwanted actions while paused, while preserving essential interactions such as chat and permission prompts.
- **Panel Integration:** Enabled chat and setup panels to remain interactive during hologram mode, allowing users to continue providing input.
- **Ring Component:** Prevented menu interactions while hologram mode is active.

## Testing and Improvements

- **Connect Four Tests:** Added tests covering game mechanics, winning conditions, and chat interactions.
- **Editor Window Tests: (BETA)** Added tests for file opening, saving, error handling, and validation of supported file types and sizes.
- **Hologram Tests:** Added tests covering permission requests, chat interactions, setup panels, and component behavior during hologram mode.
- **Behavior Validation:** Verified that only relevant interactions are processed while the hologram is active, ensuring consistent and predictable behavior across components.