.PHONY: build lint install uninstall clean shell-test media

build:
	./scripts/build.sh

lint:
	./scripts/lint.sh

install:
	./install.sh

uninstall:
	./install.sh --uninstall

clean:
	rm -rf dist

shell-test:
	./tools/shell-test/run.sh

media:
	./scripts/capture-media.sh
