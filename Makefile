.PHONY: build lint install uninstall clean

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
