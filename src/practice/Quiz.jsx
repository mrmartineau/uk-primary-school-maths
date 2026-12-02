import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js'
import { Bar, BigButton, Clock, Confetti, Keypad, Modal, Polygon, ScratchPad, useBurst } from './components'
import { Toolbox, Ways } from './Tools'
import { methodsFor } from './methods'
import { checkAnswer, scaleLabel, TOPIC_BY_ID } from './questions'
import { buildQuestions, nextQuestion, pointsFor } from './session'
import { recordAnswer } from './store'
import { sfx } from './sound'

const PRAISE = ['Brilliant!', 'Super!', 'Yes!', 'Awesome!', 'Nailed it!', 'Spot on!', 'Fantastic!', 'Wow!']
const ENCOURAGE = ['Nearly! Have a hint 👇', 'Not quite. Try again!', 'Good try! Look at the hint.']

export default function Quiz(props) {
  const cfg = props.config
  const isBlitz = cfg.mode === 'blitz'
  const [questions, setQuestions] = createSignal(isBlitz ? [nextQuestion(cfg)] : buildQuestions(cfg))
  const [i, setI] = createSignal(0)
  const [value, setValue] = createSignal('')
  const [phase, setPhase] = createSignal('ask') // ask | retry | right | reveal
  const [msg, setMsg] = createSignal('')
  const [shake, setShake] = createSignal(0)
  const [gain, setGain] = createSignal(null)
  const [burst, fire] = useBurst()
  const [levelMsg, setLevelMsg] = createSignal('')
  const [timeLeft, setTimeLeft] = createSignal(cfg.seconds || 0)

  let streak = 0
  const stats = { correct: 0, total: 0, points: 0, bestStreak: 0, wrong: [], levelUps: [] }
  const q = createMemo(() => questions()[i()])
  const topic = createMemo(() => TOPIC_BY_ID[q()?.topic])
  const methods = createMemo(() => (q() ? methodsFor(q()) : []))
  const [tools, setTools] = createSignal(false)
  const [pad, setPad] = createSignal(false)
  // Rounding ladder: one answer per row, typed in any order. row() is the row the keypad types into
  const [cells, setCells] = createSignal([])
  const [row, setRow] = createSignal(0)
  const ladder = () => q()?.visual?.type === 'ladder'
  const shown = () => phase() === 'reveal' || phase() === 'ways'
  const input = () => (ladder() ? cells()[row()] || '' : value())
  const setInput = (v) => (ladder() ? setCells((c) => { const n = [...c]; n[row()] = v; return n }) : setValue(v))
  function go() {
    if (!ladder()) return submit()
    if (!input()) return
    const all = q().visual.rows.map((_, k) => cells()[k] || '')
    // next empty row after this one (wrapping round); none left = check them all
    const empty = all.map((_, k) => (row() + 1 + k) % all.length).find((k) => !all[k])
    if (empty === undefined) submit(all.join(' / '))
    else setRow(empty)
  }
  let timer
  let advanceTimer
  let tickTimer
  // Countdown shown after a right answer so there's time to tap "See other ways"
  const [countdown, setCountdown] = createSignal(null) // { ms, left }
  function startCountdown(ms) {
    clearInterval(tickTimer)
    const end = Date.now() + ms
    setCountdown({ ms, left: Math.ceil(ms / 1000) })
    tickTimer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      setCountdown((c) => (c ? { ...c, left } : c))
      if (left <= 0) clearInterval(tickTimer)
    }, 200)
    advanceTimer = setTimeout(next, ms)
  }
  function stopCountdown() {
    clearInterval(tickTimer)
    setCountdown(null)
  }

  if (!questions().length) queueMicrotask(() => props.onDone(stats))

  // Enter skips the countdown after a right answer
  const onEnter = (e) => {
    // defaultPrevented: this is the same Enter the Keypad used to submit the answer
    if (e.key !== 'Enter' || e.repeat || e.defaultPrevented || phase() !== 'right' || !countdown() || tools()) return
    // Enter on a focused button ("See other ways") should press that button instead
    const el = e.target instanceof Element ? e.target.closest('button, a, input, select, textarea') : null
    if (el && !el.disabled) return
    e.preventDefault()
    next()
  }
  window.addEventListener('keydown', onEnter)
  onCleanup(() => window.removeEventListener('keydown', onEnter))

  onMount(() => {
    if (isBlitz) {
      timer = setInterval(() => {
        setTimeLeft((t) => {
          if (t <= 1) {
            clearInterval(timer)
            finish()
            return 0
          }
          return t - 1
        })
      }, 1000)
    }
  })
  onCleanup(() => { clearInterval(timer); clearInterval(tickTimer); clearTimeout(advanceTimer) })

  let finished = false
  function finish() {
    if (finished) return
    finished = true
    clearTimeout(advanceTimer)
    props.onDone(stats)
  }

  function next() {
    setTools(false)
    clearTimeout(advanceTimer)
    stopCountdown()
    setValue('')
    setCells([])
    setRow(0)
    setMsg('')
    setGain(null)
    setLevelMsg('')
    if (isBlitz) {
      if (finished) return
      setQuestions((qs) => [...qs, nextQuestion(cfg)])
      setI((n) => n + 1)
      setPhase('ask')
      return
    }
    if (i() + 1 >= questions().length) return finish()
    setI((n) => n + 1)
    setPhase('ask')
  }

  function submit(answer) {
    const p = phase()
    if (p === 'right' || p === 'reveal' || p === 'ways') return
    const ans = answer ?? value()
    if (!ans) return
    const ok = checkAnswer(q(), ans)
    const firstTry = p === 'ask'
    if (ok) {
      streak += 1
      stats.bestStreak = Math.max(stats.bestStreak, streak)
      stats.correct += firstTry ? 1 : 0
      stats.total += 1
      const pts = pointsFor(q(), { firstTry, streak: firstTry ? streak : 0 })
      stats.points += pts
      const { levelChange } = recordAnswer(q(), true, pts, firstTry)
      if (levelChange > 0) {
        stats.levelUps.push(q().topic)
        setLevelMsg(`🚀 Level up! ${topic().name} is now level ${q().level + 1}`)
        sfx.levelUp()
      } else sfx.correct()
      setGain(pts)
      setMsg(firstTry ? PRAISE[Math.floor(Math.random() * PRAISE.length)] : 'You got there! 💪')
      setPhase('right')
      fire()
      if (isBlitz) advanceTimer = setTimeout(next, 500)
      else startCountdown(levelChange > 0 ? 6000 : 4500)
    } else {
      sfx.wrong()
      setShake((n) => n + 1)
      streak = 0
      if (firstTry && !isBlitz) {
        setMsg(ENCOURAGE[Math.floor(Math.random() * ENCOURAGE.length)])
        setValue('')
        // ladder: keep the rows they got right, clear the wrong ones
        if (ladder()) {
          const want = q().answer.split(' / ')
          const kept = cells().map((x, k) => (checkAnswer({ answer: want[k] }, x) ? x : ''))
          setCells(kept)
          setRow(kept.findIndex((x) => !x))
        }
        setPhase('retry')
      } else {
        stats.total += 1
        stats.wrong.push(q())
        const { levelChange } = recordAnswer(q(), false, 0, false)
        if (levelChange < 0) setLevelMsg(`We'll make ${topic().name} a bit easier for a while 🙂`)
        setMsg('Not this time. Here are some ways to work it out 👇')
        setPhase('reveal')
        if (isBlitz) advanceTimer = setTimeout(next, 1400)
      }
    }
  }

  function dontKnow() {
    if (phase() === 'right' || phase() === 'reveal') return
    sfx.tap()
    streak = 0
    stats.total += 1
    stats.wrong.push(q())
    recordAnswer(q(), false, 0, false)
    setMsg('That’s OK! Here are some ways to work it out 👇')
    setPhase('reveal')
  }

  function otherWays() {
    clearTimeout(advanceTimer)
    stopCountdown()
    sfx.tap()
    setMsg('Nice! Here are some other ways to do it:')
    setPhase('ways')
  }

  const progress = () => (isBlitz ? timeLeft() / cfg.seconds : i() / questions().length)

  return (
    <div class="mx-auto flex min-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col gap-2.5 sm:gap-3">
      <div class="flex items-center gap-3">
        <button type="button" class="btn-3d grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-xl dark:bg-white/10" aria-label="Stop" onClick={() => (stats.total ? finish() : props.onQuit())}>
          ✕
        </button>
        <Bar value={progress()} color={isBlitz && timeLeft() <= 10 ? 'bg-gradient-to-r from-rose-400 to-red-600' : undefined} />
        <div class="shrink-0 rounded-full bg-white px-3 py-1.5 text-sm font-black text-violet-800 dark:bg-white/10 dark:text-violet-100">
          {isBlitz ? `⏱️ ${timeLeft()}s` : `${Math.min(i() + 1, questions().length)}/${questions().length}`}
        </div>
      </div>

      <Show when={q()}>
        <div class={`relative flex flex-1 flex-col gap-3 ${phase() === 'reveal' || phase() === 'ways' ? '' : 'md:flex-row md:items-stretch'}`}>
          {/* Question card */}
          <div
            class={`relative flex flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-3xl bg-gradient-to-br p-4 pt-9 text-center sm:gap-3 sm:p-5 sm:pt-10 text-white shadow-lg ${topic().color}`}
          >
            <div class="absolute left-4 top-3 flex items-center gap-2 text-sm font-bold opacity-90">
              <span>{topic().emoji}</span> {topic().name} · {q().stretch ? `💪 Stretch ${scaleLabel(q().stretch)}` : `L${q().level}`}
            </div>
            <Show when={isBlitz}>
              <div class="absolute right-4 top-3 text-sm font-black">✅ {stats.correct}</div>
            </Show>
            <div class="rounded-3xl bg-white/95 p-1.5 empty:hidden">
              <Show when={q().visual?.type === 'clock'}><Clock h={q().visual.h} m={q().visual.m} /></Show>
              <Show when={q().visual?.type === 'polygon'}><Polygon sides={q().visual.sides} /></Show>
            </div>
            <p class={`text-balance font-black leading-tight drop-shadow-sm ${q().text.length > 40 ? 'text-xl sm:text-3xl' : q().text.length > 22 ? 'text-3xl sm:text-4xl' : 'text-4xl sm:text-5xl'}`}>
              {q().text}
            </p>

            <Show when={q().kind === 'number'}>
              <Show keyed when={shake() + 1}>
                <Show when={ladder()} fallback={<div
                  class={`min-h-14 min-w-40 rounded-2xl bg-white/95 px-5 py-1.5 text-4xl font-black text-violet-900 shadow-inner sm:text-5xl ${shake() ? 'shake' : ''}`}
                  aria-live="polite"
                >
                  {q().unit === '£' ? '£' : ''}
                  {(phase() === 'reveal' || phase() === 'ways' ? q().answer : value()).replace(/-/g, '−') || <span class="opacity-30">?</span>}
                  {q().unit === 'p' ? 'p' : ''}
                </div>}>
                  <Ladder q={q()} cells={cells()} row={row()} onPick={setRow} shown={shown()} hint={phase() === 'retry'} shake={shake()} />
                </Show>
              </Show>
            </Show>

            <Show when={gain()}>
              <div class="float-up pointer-events-none absolute right-6 top-1/3 text-4xl font-black text-yellow-200 drop-shadow">+{gain()}</div>
            </Show>
          </div>

          {/* Answer area */}
          <div class={`flex flex-col justify-end gap-2 sm:gap-3 ${phase() === 'reveal' || phase() === 'ways' ? 'mx-auto w-full max-w-xl' : 'md:w-80 lg:w-[26rem]'}`}>
            {/* keyed on the question so each new question gets a clean pad */}
            <Show keyed when={pad() && !isBlitz && i() + 1}>
              <ScratchPad class="h-48 md:h-64" />
            </Show>
            <Show when={msg()}>
              <div
                class={`pop-in rounded-2xl px-3 py-2 text-center font-bold ${phase() === 'right' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-100' : phase() === 'reveal' || phase() === 'ways' ? 'bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100' : 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100'}`}
              >
                <div>{msg()}</div>
                <Show when={phase() === 'retry'}>
                  <div class="text-sm font-semibold sm:text-base">💡 {q().hint}</div>
                </Show>
                <Show when={phase() === 'reveal' && isBlitz}>
                  <div class="text-sm font-semibold sm:text-base">{q().explain}</div>
                </Show>
                <Show when={phase() === 'right' && !isBlitz && countdown()}>
                  <div class="mt-2 flex items-center justify-center gap-3">
                    <Show when={methods().length > 1}>
                      <button type="button" class="btn-3d rounded-full bg-white px-4 py-2.5 text-base font-black text-emerald-800 dark:bg-white/10 dark:text-emerald-100" onClick={otherWays}>
                        🔍 See other ways
                      </button>
                    </Show>
                    <button type="button" class="relative grid h-12 w-12 shrink-0 place-items-center" onClick={() => { sfx.tap(); next() }} aria-label={`Next question in ${countdown().left} seconds. Tap to go now.`}>
                      <svg viewBox="0 0 48 48" class="absolute inset-0 -rotate-90">
                        <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width="5" class="text-emerald-200 dark:text-emerald-900" />
                        <Show keyed when={countdown().ms}>
                          {(ms) => (
                            <circle
                              cx="24" cy="24" r="20" fill="none" stroke="#10b981" stroke-width="5" stroke-linecap="round"
                              stroke-dasharray="125.66" class="ring-drain" style={{ 'animation-duration': `${ms}ms` }}
                            />
                          )}
                        </Show>
                      </svg>
                      <span class="relative text-lg font-black">{countdown().left || '➜'}</span>
                    </button>
                  </div>
                  <p class="mt-1 text-xs font-semibold opacity-70">Tap the circle to go now</p>
                </Show>
                <Show when={levelMsg()}>
                  <div class="text-sm">{levelMsg()}</div>
                </Show>
              </div>
            </Show>

            <Show
              when={(phase() !== 'reveal' && phase() !== 'ways') || isBlitz}
              fallback={
                <>
                  <Ways methods={methods()} />
                  <BigButton class="w-full" color="bg-sky-500" onClick={next}>
                    Got it, next ➜
                  </BigButton>
                </>
              }
            >
              <Show
                when={q().kind === 'choice'}
                fallback={<Keypad value={input()} onInput={setInput} onSubmit={go} keys={q().keys} disabled={phase() === 'right' || phase() === 'reveal' || tools()} />}
              >
                <div class="grid grid-cols-2 gap-3">
                  <For each={q().choices}>
                    {(c) => (
                      <button
                        type="button"
                        disabled={phase() === 'right'}
                        onClick={() => submit(c)}
                        class="btn-3d min-h-16 rounded-2xl bg-white px-3 py-4 text-xl font-black capitalize text-violet-900 dark:bg-violet-950 dark:text-violet-100"
                      >
                        {c}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={!isBlitz}>
                <div class="grid grid-cols-4 gap-2">
                  <button type="button" class="btn-3d rounded-2xl bg-white px-2 py-2 text-sm font-black text-violet-800 dark:bg-white/10 dark:text-violet-100" onClick={() => { sfx.tap(); setTools(true) }}>
                    🧰 Tools
                  </button>
                  <button type="button" aria-pressed={pad()} class={`btn-3d rounded-2xl px-2 py-2 text-sm font-black ${pad() ? 'bg-violet-600 text-white' : 'bg-white text-violet-800 dark:bg-white/10 dark:text-violet-100'}`} onClick={() => { sfx.tap(); setPad((x) => !x) }}>
                    ✏️ Pad
                  </button>
                  <button
                    type="button"
                    disabled={phase() !== 'ask'}
                    class="btn-3d rounded-2xl bg-white px-2 py-2 text-sm font-black text-amber-700 dark:bg-white/10 dark:text-amber-200"
                    onClick={() => { sfx.tap(); setMsg('Here’s a hint:'); setPhase('retry') }}
                  >
                    💡 Hint
                  </button>
                  <button type="button" disabled={phase() === 'right'} class="btn-3d rounded-2xl bg-white px-2 py-2 text-sm font-black text-sky-700 dark:bg-white/10 dark:text-sky-200" onClick={dontKnow}>
                    🤷 Don’t know
                  </button>
                </div>
              </Show>
            </Show>
          </div>

          <Modal open={tools()} onClose={() => setTools(false)} label="Toolbox">
            <div class="mb-2 flex items-center justify-between">
              <p class="text-xl font-black">🧰 Toolbox</p>
              <button type="button" class="btn-3d rounded-full bg-violet-600 px-4 py-1.5 font-black text-white" onClick={() => setTools(false)}>Done</button>
            </div>
            <p class="mb-2 rounded-xl bg-violet-50 p-2 text-center font-black dark:bg-white/5">{q().text}</p>
            <Toolbox topic={q().topic} question={q()} />
          </Modal>

          <Show keyed when={burst()}>
            <Confetti />
          </Show>
        </div>
      </Show>
    </div>
  )
}

/** One number, rounded to each place in a table: like doing it on paper */
function Ladder(props) {
  const n = () => String(props.q.visual.n)
  const want = () => props.q.answer.split(' / ')
  const row = () => props.row
  // the digit that decides the current row: ones for 10, tens for 100…
  const look = () => (props.hint ? n().length - String(props.q.visual.rows[row()] ?? '').length + 1 : -1)
  const cell = (k) => (props.shown ? want()[k] : props.cells[k] || '')
  return (
    <div class={`w-full max-w-xs rounded-2xl bg-white/95 px-4 py-2 text-violet-900 shadow-inner ${props.shake ? 'shake' : ''}`} aria-live="polite">
      <div class="pb-1 text-center text-4xl font-black tracking-widest sm:text-5xl">
        <For each={[...n()]}>{(d, k) => <span class={k() === look() ? 'underline decoration-amber-500 decoration-4 underline-offset-8' : ''}>{d}</span>}</For>
      </div>
      <For each={props.q.visual.rows}>
        {(to, k) => (
          <button
            type="button"
            disabled={props.shown}
            aria-pressed={!props.shown && k() === row()}
            aria-label={`Nearest ${to}: ${cell(k()) || 'empty'}`}
            onClick={() => { sfx.tap(); props.onPick(k()) }}
            class={`grid w-full grid-cols-[3.5rem_1fr_1.5rem] items-center border-t-2 border-violet-200 px-1 py-1 text-left ${!props.shown && k() === row() ? 'bg-amber-100' : ''}`}
          >
            <span class="text-sm font-bold opacity-70">{to}</span>
            <span class="text-3xl font-black sm:text-4xl">{cell(k()) || <span class="opacity-30">?</span>}</span>
            <span class="text-xl font-black" aria-hidden="true">{cell(k()) && (k() !== row() || props.shown) ? (Number(cell(k())) >= props.q.visual.n ? '↑' : '↓') : ''}</span>
          </button>
        )}
      </For>
    </div>
  )
}
