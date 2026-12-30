def read_document(file_path: str) -> str:
    with open(file_path, "r", encoding="utf-8") as file:
        content = file.read()
        if not content.strip():
            raise ValueError("File is empty")
        return content


def extract_document(*, text: str | None = None, file_bytes: bytes | None = None,
                     filename: str | None = None) -> str:
    """Extract untrusted input from bytes; filenames are never opened."""
    import json
    import subprocess
    import sys
    from pathlib import Path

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
            if file_bytes.startswith(b'%PDF-') or b'\x00' in file_bytes:
                raise ValueError('File content does not match text format')
            content = file_bytes.decode('utf-8')
        elif suffix == '.pdf':
            if not file_bytes.startswith(b'%PDF-'):
                raise ValueError('Invalid PDF content')
            try:
                parsed = subprocess.run(
                    [sys.executable, '-m', 'src.pdf_worker'], input=file_bytes,
                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    timeout=8, check=False)
                if parsed.returncode:
                    raise ValueError('Invalid, Encrypted or oversized PDF')
                content = json.loads(parsed.stdout)['text']
            except (subprocess.TimeoutExpired, KeyError, json.JSONDecodeError) as error:
                raise ValueError('PDF processing limit exceeded or invalid PDF') from error
        else:
            raise ValueError('Unsupported document format')
    if size > 10 * 1024 * 1024:
        raise ValueError('Document exceeds 10 MB')
    if len(content) > 100_000:
        raise ValueError('Extracted text exceeds the processing limit')
    if not content.strip():
        raise ValueError('Document has no extractable text')
    return content.replace('\r\n', '\n').replace('\r', '\n')
