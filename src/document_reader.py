def read_document(file_path: str) -> str:
    with open(file_path, "r", encoding="utf-8") as file:
        content = file.read()
        if not content.strip():
            raise ValueError("File is empty")
        return content


def extract_document(*, text: str | None = None, file_bytes: bytes | None = None,
                     filename: str | None = None) -> str:
    """Extract untrusted input from bytes; filenames are never opened."""
    from io import BytesIO
    from pathlib import Path
    from pypdf import PdfReader

    if (text is None) == (file_bytes is None):
        raise ValueError('Provide exactly one of text or file_bytes')
    if text is not None:
        content = text
        size = len(text.encode('utf-8'))
    else:
        size = len(file_bytes)
        if size > 10 * 1024 * 1024:
            raise ValueError('Document exceeds 10 MB')
        suffix = Path(filename or '').suffix.lower()
        if suffix == '.txt':
            content = file_bytes.decode('utf-8')
        elif suffix == '.pdf':
            try:
                pdf = PdfReader(BytesIO(file_bytes))
                if pdf.is_encrypted:
                    raise ValueError('Encrypted PDF is unsupported')
                content = '\n'.join(page.extract_text() or '' for page in pdf.pages)
            except ValueError:
                raise
            except Exception as error:
                raise ValueError('Invalid PDF') from error
        else:
            raise ValueError('Unsupported document format')
    if size > 10 * 1024 * 1024:
        raise ValueError('Document exceeds 10 MB')
    if not content.strip():
        raise ValueError('Document has no extractable text')
    return content
