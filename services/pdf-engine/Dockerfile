# The PDF engine service: the pinned engine image of ADR 0023, unmodified, with the supervisor copied in.
#
# The supervisor is copied into the image and not mounted from the checkout. The service runs as root with every
# capability dropped, so it cannot read a directory of the host that only its owner may read, and a clone made under a
# umask of 077 has exactly such directories. The copy gives every file and directory fixed modes, whatever the modes of
# the clone. Nothing here reads vendor/pdf-engine, so a clone without submodules builds the same image.
FROM awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453

COPY --chmod=0755 supervisor/ /supervisor/
