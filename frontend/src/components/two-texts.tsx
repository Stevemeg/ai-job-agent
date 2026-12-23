/** One field that was changed in two places. Both texts are there, and the
 * author chooses; the field itself comes back with the one that was chosen. */
import { cn } from 'cn'
import { Button } from '@/components/ui/button'

export type Answer = 'mine' | 'theirs'

interface TwoTextsProps {
  /** Takes the focus. */
  id: string
  label: string
  mine: string
  theirs: string
  /** Where the other text is: "Version 2". */
  saved: string
  onChoose: (answer: Answer) => void
  /** How the field shows its text. */
  className?: string
}

export function TwoTexts({ id, label, mine, theirs, saved, onChoose, className }: TwoTextsProps) {
  const texts: { answer: Answer; title: string; text: string }[] = [
    { answer: 'mine', title: 'Your text', text: mine },
    { answer: 'theirs', title: saved, text: theirs },
  ]
  return (
    <div role="group" id={id} tabIndex={-1} aria-label={label} className="flex w-full flex-col gap-1.5">
      <p className="leading-tight font-semibold">{label}</p>
      <p className="text-sm text-muted-foreground">
        It was changed in both places. Choose one text. You can still edit it after that.
      </p>
      <div className="grid gap-x-8 md:grid-cols-2">
        {texts.map(({ answer, title, text }) => (
          <div key={answer} className="flex flex-col items-start gap-2.5 border-t py-3.5">
            <p className="text-sm font-semibold">{title}</p>
            {text.trim() ? (
              <p className={cn('max-w-full break-words whitespace-pre-line', className)}>{text}</p>
            ) : (
              <p className="text-muted-foreground">Nothing: it was taken out.</p>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onChoose(answer)
              }}
              className="mt-auto"
            >
              {answer === 'mine' ? 'Keep my text' : 'Take this one'}{' '}
              <span className="sr-only">for {label}</span>
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
