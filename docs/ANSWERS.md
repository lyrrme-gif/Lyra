# How Lyra decides how to answer

One function decides: `engine/brain/answer_mode.py` -> `decide(command)`. It is pure rules (no network, no model), so it is
fast and fully tested (`engine/tests/brain/test_answer_mode.py`, about 60 real questions). The old phrase lists in
`web_island.py`, `fastpath.py` and `brain.py` are gone; they all call `decide()` now.

## The five modes

| Mode | Meaning | Examples |
|---|---|---|
| `explicit_search` | You asked for a search. Results on the island, one spoken sentence from the best result. | "search Google for cheap flights" |
| `card` | A named person, place, film or show. Knowledge card + results bar on the island, Lyra reads the first sentences. | "who is Tom Holland", "where is Machu Picchu", "tell me about Dune", "is Arcane an anime", "where can I watch Dune" |
| `search` | A fact. Live web search, then a short spoken answer from the results (1-2 sentences). Searched quietly: no results bar, no card. | "who is the president of France", "how many people live in Japan", "who won the world cup", "price of bitcoin" |
| `chat` | From the model's own knowledge. No search. | "how does a rocket work", "why is the sky blue", "how are you", "tell me a joke" |
| `local` | The PC, music, timers, maths, YouTube ...: another part of Lyra owns it, so no web search from here. | "what's my battery", "what is playing", "what is my ip", "what is 15 percent of 240" |

## Where each mode is used
1. `core/command_pipeline.py` runs stages in order. `_stage_topic_followup` (early) rewrites follow-ups; `_stage_web_search` handles
   `explicit_search` and `card` through `features/web/web_island.py`; everything else continues to the planner / agent / brain.
2. `brain/brain.py` (`ask_brain`) calls `decide()` too: `search` runs `_live_search` and answers from the results.
3. `brain/fastpath.py` `question_route()` only translates the decision into the old "research" / "chat" / None contract.

## Follow-ups and "did you mean"
- After a card, the topic is remembered for 5 minutes (`set_topic`). "how old is he" becomes "how old is Tom Holland"; "what's his
  latest movie" becomes "what's Tom Holland's latest movie". PC commands ("turn it off", "is it on") are never rewritten.
  With no topic, "how old is he" goes to the model, which asks who you mean.
- A bare name with several meanings ("Mercury") makes Lyra ask: "Do you mean Mercury (planet), Mercury (element) ...?"
  Answer with a word ("the planet"), a number ("the second one") or a name; any other reply is treated as a new question.

## The model can ask for the web
For "how/why/explain/can/does ..." questions (mode `chat`, 4+ words) the model is told it may reply exactly `[[SEARCH: query]]` when it
is unsure or the fact may have changed. Nothing of that reply is spoken (`SearchGate`); the app searches and asks again with the results.
If the search finds nothing Lyra says she could not find a reliable answer instead of guessing.

## Speed and cost
- `web_island.gather()` keeps the last 8 searches for 10 minutes, so a repeat or a follow-up is instant.
- The knowledge card is only built for `card` / `explicit_search`; plain facts skip it.
- The disambiguation lookup runs only when a short name had no card.

## Changing it
Edit the patterns or rules in `answer_mode.py`, then add the question to `CASES` in `test_answer_mode.py` and run:
`python -m pytest engine/tests/brain/test_answer_mode.py engine/tests/brain/test_answer_flow.py`.

## Short replies (Settings -> Voice -> Short replies)
Mochi sounds only replace the short "done" kind of reply ("Done", "Opening Spotify", "Volume is at 40%", a short failure like
"I couldn't find that file"). Every answer is spoken: the chat model, a web result, "who is X", explanations, anything longer
than a short acknowledgement. Rules: `engine/voice/mochi_sounds.py` (`classify`, `plan`), tests in `tests/voice/test_mochi_task_replies.py`.
