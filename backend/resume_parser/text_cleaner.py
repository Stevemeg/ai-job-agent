import re

from ..resume_engine.truthtext import FILLER_SUFFIXES

# A word a line break split at a hyphen, as PDF text keeps it: "gen-" ends
# one line and "erated" starts the next. Group 1 is the character before the
# hyphen, group 2 the next line's first word (lower case).
_LINE_BREAK_HYPHEN = re.compile(r"(?<=([A-Za-z0-9]))-[ \t]*\n[ \t]*(?=([a-z]+))")


def join_line_break_hyphens(text):
    """Undo hyphenation at a line break. When the next line starts in lower
    case (a continuation) after a lower-case letter and a hyphen, the word
    was split: "gen-\\nerated" -> "generated". The profile's Part D text
    kept it as "gen- erated", and the claim verifier rejected a true
    claim's quote ("generated images") as not in the profile.

    Otherwise the hyphen belongs to a compound and stays, without the line
    break: after a capital or a digit ("RAG-\\nbased" -> "RAG-based"), or
    before a compound suffix (truthtext.FILLER_SUFFIXES: "Streamlit-\\nbased"
    -> "Streamlit-based", "data-\\ndriven" -> "data-driven"). A next line
    that starts in upper case or with a digit is left alone (a title, a
    bullet, a date range).

    A compound split right at its hyphen before another word
    ("real-\\ntime") is joined too ("realtime"): the PDF text can't tell
    it from a split word."""
    def _join(m):
        if m.group(1).islower() and m.group(2) not in FILLER_SUFFIXES:
            return ""
        return "-"
    return _LINE_BREAK_HYPHEN.sub(_join, text)


def clean_resume_text(text):

    # Preserve line structure
    text = re.sub(r'[ \t]+', ' ', text)

    # Remove excessive blank lines
    text = re.sub(r'\n+', '\n', text)

    # Words split over two lines ("gen-\nerated")
    text = join_line_break_hyphens(text)

    return text.strip()
