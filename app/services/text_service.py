from __future__ import annotations

import requests
from bs4 import BeautifulSoup


class TextService:

    @staticmethod
    def extract_text(url: str) -> str | None:
        if not isinstance(url, str) or not url.strip():
            return None
        try:
            response = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
            response.raise_for_status()
            soup = BeautifulSoup(response.text, "lxml")
            paragraphs = soup.find_all("p")
            text = " ".join(p.get_text(" ", strip=True) for p in paragraphs).strip()
            return text or None
        except Exception:
            return None

    
    def clean_specified_text(self,media_name: str, text: str) -> str:
        if media_name == "cnn.com":
            return self._clean_CNN_text(text)
        elif media_name == "foxnews.com":
            return self._clean_Fox_text(text)
        else:
            return text

    @staticmethod
    def _clean_CNN_text(text: str) -> str:
        import re
        # Remove the copyright notice and everything after for CNN pattern
        # The pattern: "© 20** Cable News Network"
        pattern = r"(© 20\d{2} Cable News Network.*$)"
        text = re.sub(pattern, "", text, flags=re.DOTALL)
        return text
    
    @staticmethod
    def _clean_Fox_text(text: str) -> str:
        #delete This material may not be published, broadcast, rewritten, or redistributed. ©2026 FOX News Network, LLC. All rights reserved.
        #delete everything after the pattern: "Get the recap of top opinion commentary and original content throughout the week."
        #delete all CAPS symbols combos
        import re

        # Remove specific copyright/redistribution notice and similar lines
        text = re.sub(
            r"This material may not be published, broadcast, rewritten, or redistributed\. ©\d{4} FOX News Network, LLC\. All rights reserved\.",
            "",
            text,
            flags=re.IGNORECASE,
        )

        # Remove everything after Fox commentary recap marker, if present
        recap_pattern = r"By entering your email and clicking the Subscribe button"
        idx = re.search(recap_pattern, text)
        if idx:
            pos = idx.start()
            text = text[:pos]

        # Delete all ALL-CAPS words of 2+ characters (likely headers/irrelevant)
        text = re.sub(r"\b[A-Z]{2,}(?:\s+[A-Z]{2,})*\b", "", text)

        # Replace multiple whitespace/newlines with a single space
        text = re.sub(r"\s+", " ", text)
        return text.strip()
