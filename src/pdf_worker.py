"""Isolated PDF parser. Protocol: PDF bytes in, bounded JSON text out."""
import io
import json
import sys


def main():
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (6, 6))
        resource.setrlimit(resource.RLIMIT_DATA, (512 * 1024 * 1024,) * 2)
    except (ImportError, ValueError, OSError):
        pass  # Parent still enforces a wall-clock timeout on every platform.
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(sys.stdin.buffer.read(10 * 1024 * 1024 + 1)))
        if reader.is_encrypted or len(reader.pages) > 100:
            raise ValueError()
        parts = []
        count = 0
        for page in reader.pages:
            text = page.extract_text() or ''
            count += len(text)
            if count > 100_000:
                raise ValueError()
            parts.append(text)
        sys.stdout.write(json.dumps({'text': '\n'.join(parts)}))
    except Exception:
        sys.exit(1)


if __name__ == '__main__':
    main()
