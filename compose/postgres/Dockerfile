# The database service: the pinned PostgreSQL image with the script that creates the roles migrator and app at first start.
#
# The script is copied into the image and not mounted from the checkout. The image runs its init scripts as the user
# postgres, which cannot read a file that only the owner of the clone may read, and a clone made under a umask of 077
# has exactly such files. The copy gives the script fixed modes, whatever the modes of the clone. The test harness of
# packages/db builds this same directory, so the tests and the stack start one image.
FROM postgres:16@sha256:3950ad7c3148ca2175ef1b6c36c9efbf78957ae8fbe8b3a5d7c35af50500382f

COPY --chmod=0755 init-roles.sh /docker-entrypoint-initdb.d/10-init-roles.sh
