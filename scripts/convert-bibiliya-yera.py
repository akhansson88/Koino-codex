#!/usr/bin/env python3
"""Convert the Kinyarwanda Bibiliya Yera XML into KOINO's flat verse source.

Source: https://github.com/Beblia/Holy-Bible-XML-Format (388 stars, the
most-starred public Bible repository that ships the complete Kinyarwanda
Bibiliya Yera), file Kinyarwanda2001Bible.xml, commit
61622da8959f66266a977e50effd9534e9093384. The XML header identifies the text
as "Rwandan Kinyarwanda (BYSB) 2001 (Bibiliya Yera)", © Bible Society of
Rwanda, 2001.

The source stores 66 books in canonical order, each with numbered chapters and
numbered verses. KOINO stores a flat {"Genesis 1:1": "..."} map, the same shape
as kjv-verses-1769.json. The converter only collapses whitespace (newlines,
tabs and repeated spaces) and never edits words, punctuation or letters.
"""

from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SOURCE_PATH = PROJECT_ROOT / "assets" / "bible" / "bibiliya-yera-source.xml"
OUTPUT_PATH = PROJECT_ROOT / "assets" / "bible" / "bibiliya-yera.json"

BOOKS = (
    "Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua",
    "Judges", "Ruth", "1 Samuel", "2 Samuel", "1 Kings", "2 Kings",
    "1 Chronicles", "2 Chronicles", "Ezra", "Nehemiah", "Esther", "Job",
    "Psalms", "Proverbs", "Ecclesiastes", "Solomon's Song", "Isaiah",
    "Jeremiah", "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos",
    "Obadiah", "Jonah", "Micah", "Nahum", "Habakkuk", "Zephaniah", "Haggai",
    "Zechariah", "Malachi", "Matthew", "Mark", "Luke", "John", "Acts",
    "Romans", "1 Corinthians", "2 Corinthians", "Galatians", "Ephesians",
    "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians",
    "1 Timothy", "2 Timothy", "Titus", "Philemon", "Hebrews", "James",
    "1 Peter", "2 Peter", "1 John", "2 John", "3 John", "Jude", "Revelation",
)

EXPECTED_VERSES = 31145
WHITESPACE = re.compile(r"\s+")


def verse_text(element: ET.Element) -> str:
    if list(element):
        raise ValueError(f"verse {element.get('number')} contains nested markup")
    text = element.text or ""
    # Only whitespace is normalized; every letter and punctuation mark stays.
    return WHITESPACE.sub(" ", text).strip()


def main() -> None:
    root = ET.parse(SOURCE_PATH).getroot()
    version = root.get("translation", "")
    if "Bibiliya Yera" not in version:
        raise ValueError(f"unexpected translation header: {version!r}")

    books = root.findall(".//book")
    if len(books) != len(BOOKS):
        raise ValueError(f"expected {len(BOOKS)} books, found {len(books)}")

    verses: dict[str, str] = {}
    book_names: list[str] = []
    for index, book in enumerate(books, start=1):
        if int(book.get("number", "0")) != index:
            raise ValueError(f"book {index} is numbered {book.get('number')}")
        book_name = BOOKS[index - 1]
        book_names.append(book_name)
        chapters = book.findall("chapter")
        if not chapters:
            raise ValueError(f"{book_name}: missing chapters")
        chapter_numbers = [int(chapter.get("number", "0")) for chapter in chapters]
        if chapter_numbers != list(range(1, len(chapters) + 1)):
            raise ValueError(f"{book_name}: chapter numbers are not sequential")
        for chapter in chapters:
            chapter_number = int(chapter.get("number", "0"))
            verse_elements = chapter.findall("verse")
            if not verse_elements:
                raise ValueError(f"{book_name} {chapter_number}: missing verses")
            verse_numbers = [int(verse.get("number", "0")) for verse in verse_elements]
            if verse_numbers != list(range(1, len(verse_elements) + 1)):
                raise ValueError(f"{book_name} {chapter_number}: verse numbers are not sequential")
            for verse in verse_elements:
                key = f"{book_name} {chapter_number}:{verse.get('number')}"
                if key in verses:
                    raise ValueError(f"duplicate {key}")
                text = verse_text(verse)
                if not text:
                    raise ValueError(f"{key}: empty text")
                if "#" in text:
                    # The database builder strips '#'; refuse so no source text
                    # can be silently changed.
                    raise ValueError(f"{key}: text contains '#'")
                verses[key] = text

    if len(verses) != EXPECTED_VERSES:
        raise ValueError(f"expected {EXPECTED_VERSES} verses, found {len(verses)}")

    OUTPUT_PATH.write_text(
        "{\n" + ",\n".join(json.dumps(key, ensure_ascii=False) + ":" + json.dumps(value, ensure_ascii=False) for key, value in verses.items()) + "\n}\n",
        encoding="utf-8",
    )
    print(f"Wrote {OUTPUT_PATH.relative_to(PROJECT_ROOT)}: {len(verses)} verses, {len(book_names)} books")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(error, file=sys.stderr)
        raise
